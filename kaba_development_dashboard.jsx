import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  TrendingUp,
  Layers3,
  Calculator,
  CalendarCheck,
  Building2,
  Coins,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  ReferenceLine,
} from "recharts";

// ---------- Helpers ----------
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pct = (v, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const usd = (v, digits = 0) =>
  v.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits,
  });

function npv(cashflows, discountRate) {
  return cashflows.reduce(
    (acc, cf, t) => acc + cf / Math.pow(1 + discountRate, t),
    0
  );
}

function irr(cashflows, guess = 0.15) {
  // Newton-Raphson with safe guards
  let r = guess;
  for (let i = 0; i < 100; i++) {
    let f = 0;
    let df = 0;
    for (let t = 0; t < cashflows.length; t++) {
      const denom = Math.pow(1 + r, t);
      f += cashflows[t] / denom;
      if (t > 0) df += (-t * cashflows[t]) / (denom * (1 + r));
    }
    if (Math.abs(df) < 1e-10) break;
    const rNext = r - f / df;
    if (!isFinite(rNext)) break;
    if (Math.abs(rNext - r) < 1e-7) {
      r = rNext;
      break;
    }
    r = clamp(rNext, -0.95, 5);
  }
  return r;
}

function paybackYear(cashflows) {
  let cum = 0;
  for (let t = 0; t < cashflows.length; t++) {
    cum += cashflows[t];
    if (cum >= 0) return t; // year index when breakeven
  }
  return null;
}

// Core model: returns full tables + consolidated CF + metrics
function buildModel(a) {
  const {
    landCost,
    baseConstruction,
    contingencyPct,
    villas,
    villaLeaseYear4,
    villaGrowth,
    occupancy,
    sportYear4,
    sportGrowth,
    opexPct,
    inflationPct,
    mgmtPct,
    taxPct,
    discountRate,
    valuationMethod,
    appreciationRate,
    capRate,
    exitFeePct,
  } = a;

  const years = Array.from({ length: 15 }, (_, i) => i); // 0..14
  const constructionYears = [1, 2, 3];
  const opYears = Array.from({ length: 11 }, (_, i) => i + 4); // 4..14

  const totalConstruction = baseConstruction * (1 + contingencyPct);
  const annualConstrDraw = totalConstruction / 3;
  const investedCapital = landCost + totalConstruction;

  // Development CF (Y0-3)
  const development = [
    {
      year: 0,
      land: landCost,
      construction: 0,
      contingency: 0,
      totalDevCF: -landCost,
    },
    ...constructionYears.map((y) => ({
      year: y,
      land: 0,
      construction: baseConstruction / 3,
      contingency: (baseConstruction * contingencyPct) / 3,
      totalDevCF: -annualConstrDraw,
    })),
  ];

  // Operating CF (Y4-14)
  const operating = [];
  let prevOpex = 0;
  for (let i = 0; i < opYears.length; i++) {
    const year = opYears[i];
    const t = year - 4; // 0-based op year index

    const villaRevBase = villas * villaLeaseYear4 * Math.pow(1 + villaGrowth, t);
    const villaRev = villaRevBase * occupancy;
    const sportRev = sportYear4 * Math.pow(1 + sportGrowth, t);

    const gross = villaRev + sportRev;
    const opex = year === 4 ? gross * opexPct : prevOpex * (1 + inflationPct);
    prevOpex = opex;

    const mgmtFee = gross * mgmtPct;
    const noi = gross - opex - mgmtFee;
    const tax = taxPct * Math.max(noi, 0);
    const netCF = noi - tax;

    operating.push({
      year,
      villaRev,
      sportRev,
      gross,
      opex,
      mgmtFee,
      noi,
      tax,
      netCF,
    });
  }

  const noiY14 = operating[operating.length - 1].noi;

  // Exit value
  let exitGross = 0;
  if (valuationMethod === "appreciation") {
    exitGross = investedCapital * Math.pow(1 + appreciationRate, 14);
  } else {
    exitGross = noiY14 / capRate;
  }
  const exitNet = exitGross * (1 - exitFeePct);

  // Consolidated CF (Y0-14)
  const consolidated = years.map((y) => {
    if (y === 0) return { year: y, cf: -landCost };
    if (constructionYears.includes(y)) return { year: y, cf: -annualConstrDraw };
    const op = operating.find((o) => o.year === y);
    const cf = op ? op.netCF : 0;
    return { year: y, cf: y === 14 ? cf + exitNet : cf };
  });

  const cfs = consolidated.map((d) => d.cf);
  const irrVal = irr(cfs);
  const npvVal = npv(cfs, discountRate);
  const totalPos = cfs.filter((x) => x > 0).reduce((aa, bb) => aa + bb, 0);
  const totalNeg = cfs.filter((x) => x < 0).reduce((aa, bb) => aa + bb, 0);
  const equityMultiple = totalPos / Math.abs(totalNeg || 1);
  const pb = paybackYear(cfs);

  let cum = 0;
  const cumulative = consolidated.map((d) => ({ ...d, cum: (cum += d.cf) }));

  return {
    investedCapital,
    totalConstruction,
    annualConstrDraw,
    development,
    operating,
    consolidated,
    cumulative,
    exitGross,
    exitNet,
    irrVal,
    npvVal,
    equityMultiple,
    payback: pb,
  };
}

// ---------- UI ----------
export default function KabaDevelopmentDashboard() {
  // Fixed project constants
  const landCost = 6_000_000;
  const baseConstruction = 6_000_000;
  const villas = 12;
  const villaLeaseYear4 = 100_000;
  const sportYear4 = 10_000;

  // Assumptions state
  const [contingencyPct, setContingencyPct] = useState(0.05);
  const [discountRate, setDiscountRate] = useState(0.1);
  const [exitFeePct, setExitFeePct] = useState(0.02);

  const [villaGrowth, setVillaGrowth] = useState(0.05);
  const [sportGrowth, setSportGrowth] = useState(0.2);
  const [occupancy, setOccupancy] = useState(1.0);

  const [opexPct, setOpexPct] = useState(0.2);
  const [inflationPct, setInflationPct] = useState(0.04);
  const [mgmtPct, setMgmtPct] = useState(0.15);

  const [valuationMethod, setValuationMethod] = useState("appreciation");
  const [appreciationRate, setAppreciationRate] = useState(0.05);
  const [capRate, setCapRate] = useState(0.1);

  const assumptions = {
    landCost,
    baseConstruction,
    contingencyPct,
    villas,
    villaLeaseYear4,
    villaGrowth,
    occupancy,
    sportYear4,
    sportGrowth,
    opexPct,
    inflationPct,
    mgmtPct,
    taxPct: 0.1,
    discountRate,
    valuationMethod,
    appreciationRate,
    capRate,
    exitFeePct,
  };

  const model = useMemo(() => buildModel(assumptions), [
    contingencyPct,
    discountRate,
    exitFeePct,
    villaGrowth,
    sportGrowth,
    occupancy,
    opexPct,
    inflationPct,
    mgmtPct,
    valuationMethod,
    appreciationRate,
    capRate,
  ]);

  // Sensitivities
  const capRates = [0.07, 0.08, 0.09, 0.1, 0.11, 0.12];
  const exitSensitivity = capRates.map((cr) => {
    const m = buildModel({ ...assumptions, valuationMethod: "cap", capRate: cr });
    return {
      capRate: cr,
      exitGross: m.exitGross,
      exitNet: m.exitNet,
      irr: m.irrVal,
      em: m.equityMultiple,
      npv: m.npvVal,
    };
  });
  const appComp = buildModel({ ...assumptions, valuationMethod: "appreciation" });

  const growthGrid = [0.0, 0.025, 0.05, 0.075, 0.1];
  const villaGrowthSensitivity = growthGrid.map((g) => {
    const m = buildModel({ ...assumptions, villaGrowth: g });
    return { g, irr: m.irrVal, em: m.equityMultiple, npv: m.npvVal };
  });

  const inflGrid = [0.0, 0.02, 0.04, 0.06, 0.08];
  const inflationSensitivity = inflGrid.map((inf) => {
    const m = buildModel({ ...assumptions, inflationPct: inf });
    return { inf, irr: m.irrVal, em: m.equityMultiple, npv: m.npvVal };
  });

  const opexGrid = [0.15, 0.2, 0.25, 0.3, 0.35];
  const opexSensitivity = opexGrid.map((op) => {
    const m = buildModel({ ...assumptions, opexPct: op });
    return { op, irr: m.irrVal, em: m.equityMultiple, npv: m.npvVal };
  });

  const SliderRow = ({
    label,
    value,
    setValue,
    min,
    max,
    step = 0.005,
    fmt = (x) => pct(x),
    help,
  }) => (
    <div className="mb-3">
      <div className="flex items-center justify-between text-xs mb-1 text-slate-700">
        <div className="font-medium tracking-tight">{label}</div>
        <div className="tabular-nums bg-slate-100/90 px-1.5 py-0.5 rounded-md text-[11px] ring-1 ring-slate-200/70">
          {fmt(value)}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => setValue(parseFloat(e.target.value))}
        className="w-full accent-indigo-600"
      />
      {help && <div className="text-[11px] text-slate-500 mt-0.5">{help}</div>}
    </div>
  );
  const SCALE = 1.0; // 100% default zoom

  return (
    // Scaled container (SCALE = 1.0 means 100% default zoom)
    <div className="w-full h-screen overflow-hidden bg-[radial-gradient(1200px_circle_at_0%_-20%,rgba(99,102,241,0.09),transparent_55%),radial-gradient(900px_circle_at_100%_-10%,rgba(14,165,233,0.08),transparent_50%),linear-gradient(to_bottom,#ffffff,#f8fafc)]">
      <div
        className="text-slate-900 flex h-full"
        style={{
          transform: `scale(${SCALE})`,
          transformOrigin: "top left",
          width: `${100 / SCALE}%`,
          height: `calc(100vh / ${SCALE})`,
          fontFamily:
            "Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
        }}
      >
      {/* Sidebar */}
      <aside
        className="w-72 h-full border-r border-slate-200/70 p-3 overflow-y-auto bg-white/85 backdrop-blur-xl"
      >
        <div className="sticky top-0 z-10 -mx-3 px-3 pb-2 pt-1 bg-white/95 backdrop-blur-xl border-b border-slate-200/70">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold tracking-tight">Assumptions</div>
            <div className="text-[10px] text-slate-500">Kaba Development</div>
          </div>
          <div className="text-[11px] text-slate-500">Live model controls</div>
        </div>

        {/* Invested capital read-only */}
        <div className="border border-slate-200/70 rounded-2xl p-2.5 mb-3 mt-3 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
          <div className="text-[11px] text-slate-500">Invested Capital (Equity)</div>
          <div className="text-sm font-semibold tabular-nums tracking-tight">
            {usd(model.investedCapital)}
          </div>
          <div className="text-[11px] text-slate-500">
            Land + Construction incl. contingency
          </div>
        </div>

        <Section title="Land & Funding">
          <SliderRow
            label="Construction contingency"
            value={contingencyPct}
            setValue={setContingencyPct}
            min={0}
            max={0.15}
            step={0.005}
          />
          <SliderRow
            label="Discount rate (NPV)"
            value={discountRate}
            setValue={setDiscountRate}
            min={0.05}
            max={0.2}
            step={0.005}
          />
          <SliderRow
            label="Exit transaction fee"
            value={exitFeePct}
            setValue={setExitFeePct}
            min={0.0}
            max={0.05}
            step={0.0025}
          />
        </Section>

        <Section title="Operations">
          <SliderRow
            label="Villa revenue growth"
            value={villaGrowth}
            setValue={setVillaGrowth}
            min={0}
            max={0.12}
            step={0.0025}
          />
          <SliderRow
            label="Sport club growth"
            value={sportGrowth}
            setValue={setSportGrowth}
            min={0}
            max={0.5}
            step={0.01}
          />
          <SliderRow
            label="Occupancy"
            value={occupancy}
            setValue={setOccupancy}
            min={0.5}
            max={1}
            step={0.01}
            fmt={(x) => pct(x, 0)}
          />
          <SliderRow
            label="OPEX % of revenue (Y4)"
            value={opexPct}
            setValue={setOpexPct}
            min={0.1}
            max={0.4}
            step={0.005}
          />
          <SliderRow
            label="Expense inflation (Y5+)"
            value={inflationPct}
            setValue={setInflationPct}
            min={0}
            max={0.1}
            step={0.0025}
          />
          <SliderRow
            label="Management fee %"
            value={mgmtPct}
            setValue={setMgmtPct}
            min={0}
            max={0.25}
            step={0.005}
          />
        </Section>

        <Section title="Exit">
          <div className="mb-2">
            <div className="flex items-center justify-between text-xs mb-1 text-slate-700">
              <div className="font-medium tracking-tight">Valuation method</div>
            </div>
            <select
              value={valuationMethod}
              onChange={(e) => setValuationMethod(e.target.value)}
              className="w-full border border-slate-200/80 rounded-xl text-xs p-1.5 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-100"
            >
              <option value="appreciation">Appreciation</option>
              <option value="cap">NOI / Cap Rate</option>
            </select>
          </div>
          <SliderRow
            label="Appreciation rate"
            value={appreciationRate}
            setValue={setAppreciationRate}
            min={0}
            max={0.12}
            step={0.0025}
          />
          <SliderRow
            label="Exit cap rate"
            value={capRate}
            setValue={setCapRate}
            min={0.07}
            max={0.12}
            step={0.005}
            fmt={(x) => pct(x, 1)}
          />
          <div className="text-[11px] text-slate-500 mt-1">
            Exit year fixed at Year 14
          </div>
        </Section>
      </aside>

      {/* Main */}
      <main className="flex-1 h-full overflow-y-auto p-3">
        {/* Stripe-ish top bar */}
        <div className="mb-3 rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/70 px-3 py-2 shadow-[0_2px_12px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold tracking-tight">
                Kaba Development — Project Dashboard
              </div>
              <div className="text-[11px] text-slate-500">
                Equity-only model · Years 0–14 · Sale end of Year 14
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              <Pill
                label={
                  valuationMethod === "appreciation"
                    ? "Valuation: Appreciation"
                    : "Valuation: Cap Rate"
                }
              />
              <Pill label={`Occ ${pct(occupancy, 0)}`} />
              <Pill label={`Disc ${pct(discountRate, 0)}`} />
            </div>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 mb-3">
          <KpiCard
            icon={TrendingUp}
            label="Project IRR"
            value={isFinite(model.irrVal) ? pct(model.irrVal, 1) : "—"}
            tone="indigo"
          />
          <KpiCard
            icon={Layers3}
            label="Equity Multiple"
            value={model.equityMultiple.toFixed(2) + "x"}
            tone="sky"
          />
          <KpiCard
            icon={Calculator}
            label="NPV @ Discount"
            value={usd(model.npvVal, 0)}
            tone="violet"
          />
          <KpiCard
            icon={CalendarCheck}
            label="Payback Year"
            value={model.payback !== null ? `Year ${model.payback}` : "Never"}
            tone="slate"
          />
          <KpiCard
            icon={Building2}
            label="Exit Gross"
            value={usd(model.exitGross, 0)}
            tone="indigo"
          />
          <KpiCard
            icon={Coins}
            label="Exit Net"
            value={usd(model.exitNet, 0)}
            tone="sky"
          />
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
          <Panel title="Annual Equity Cash Flow (incl. exit)">
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={model.consolidated} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cfGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(79,70,229,0.9)" />
                      <stop offset="100%" stopColor="rgba(14,165,233,0.8)" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="year" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => (v / 1_000_000).toFixed(1) + "M"} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 10 }} formatter={(v) => usd(v)} labelFormatter={(l) => `Year ${l}`} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  <Bar dataKey="cf" fill="url(#cfGrad)" radius={[6, 6, 6, 6]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel title="Cumulative Cash Flow">
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={model.cumulative} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cumGrad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="rgba(79,70,229,0.9)" />
                      <stop offset="100%" stopColor="rgba(14,165,233,0.9)" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="year" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => (v / 1_000_000).toFixed(1) + "M"} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 10 }} formatter={(v) => usd(v)} labelFormatter={(l) => `Year ${l}`} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  <Line type="monotone" dataKey="cum" dot={false} strokeWidth={2.25} stroke="url(#cumGrad)" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>

        {/* Tables */}
        <div className="grid grid-cols-1 gap-3 mb-3">
          <Panel title="Development Cash Flow (Years 0–3)">
            <TableShell>
              <SmallTable>
                <thead className="sticky top-0 bg-white/95 backdrop-blur">
                  <tr>
                    <Th>Year</Th>
                    <Th className="text-right">Land</Th>
                    <Th className="text-right">Base CAPEX</Th>
                    <Th className="text-right">Contingency</Th>
                    <Th className="text-right">Total Dev CF</Th>
                  </tr>
                </thead>
                <tbody>
                  {model.development.map((r, idx) => (
                    <tr key={r.year} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                      <Td>Y{r.year}</Td>
                      <Td className="text-right tabular-nums">{usd(r.land)}</Td>
                      <Td className="text-right tabular-nums">{usd(r.construction)}</Td>
                      <Td className="text-right tabular-nums">{usd(r.contingency)}</Td>
                      <Td className="text-right tabular-nums">{usd(r.totalDevCF)}</Td>
                    </tr>
                  ))}
                </tbody>
              </SmallTable>
            </TableShell>
          </Panel>

          <Panel title="Operating Cash Flow Detail (Years 4–14)">
            <TableShell>
              <div className="overflow-x-auto">
                <SmallTable className="min-w-[860px]">
                  <thead className="sticky top-0 bg-white/95 backdrop-blur">
                    <tr>
                      <Th>Year</Th>
                      <Th className="text-right">Villa Rev</Th>
                      <Th className="text-right">Sport Rev</Th>
                      <Th className="text-right">Gross Rev</Th>
                      <Th className="text-right">OPEX</Th>
                      <Th className="text-right">Mgmt Fee</Th>
                      <Th className="text-right">NOI</Th>
                      <Th className="text-right">Tax</Th>
                      <Th className="text-right">Net CF</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.operating.map((r, idx) => (
                      <tr key={r.year} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                        <Td>Y{r.year}</Td>
                        <Td className="text-right tabular-nums">{usd(r.villaRev)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.sportRev)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.gross)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.opex)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.mgmtFee)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.noi)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.tax)}</Td>
                        <Td className="text-right tabular-nums">{usd(r.netCF)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </SmallTable>
              </div>
            </TableShell>
          </Panel>
        </div>

        {/* Sensitivities */}
        <div className="grid grid-cols-1 gap-3 mb-6">
          <Panel title="Exit Valuation Sensitivity (Year 14)">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2 overflow-x-auto">
                <TableShell>
                  <SmallTable className="min-w-[640px]">
                    <thead className="sticky top-0 bg-white/95 backdrop-blur">
                      <tr>
                        <Th>Cap Rate</Th>
                        <Th className="text-right">Exit Gross</Th>
                        <Th className="text-right">Exit Net</Th>
                        <Th className="text-right">IRR</Th>
                        <Th className="text-right">Equity Mult.</Th>
                        <Th className="text-right">NPV</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {exitSensitivity.map((r, idx) => (
                        <tr key={r.capRate} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                          <Td>{pct(r.capRate, 1)}</Td>
                          <Td className="text-right tabular-nums">{usd(r.exitGross)}</Td>
                          <Td className="text-right tabular-nums">{usd(r.exitNet)}</Td>
                          <Td className="text-right tabular-nums">{pct(r.irr, 1)}</Td>
                          <Td className="text-right tabular-nums">{r.em.toFixed(2)}x</Td>
                          <Td className="text-right tabular-nums">{usd(r.npv)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </SmallTable>
                </TableShell>
              </div>

              <div className="border border-slate-200/70 rounded-2xl p-2.5 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
                <div className="text-xs font-semibold mb-1">Method A (Appreciation)</div>
                <div className="text-[11px] text-slate-500">Using current appreciation rate</div>
                <div className="mt-2 space-y-1 text-xs">
                  <KV label="Appreciation rate" value={pct(appreciationRate)} />
                  <KV label="Exit gross" value={usd(appComp.exitGross)} />
                  <KV label="Exit net" value={usd(appComp.exitNet)} />
                  <KV label="IRR" value={pct(appComp.irrVal, 1)} />
                  <KV label="Equity multiple" value={appComp.equityMultiple.toFixed(2) + "x"} />
                  <KV label="NPV" value={usd(appComp.npvVal)} />
                </div>
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Panel title="Villa Growth Sensitivity">
              <TableShell>
                <SmallTable>
                  <thead className="sticky top-0 bg-white/95 backdrop-blur">
                    <tr>
                      <Th>Growth</Th>
                      <Th className="text-right">IRR</Th>
                      <Th className="text-right">EM</Th>
                      <Th className="text-right">NPV</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {villaGrowthSensitivity.map((r, idx) => (
                      <tr key={r.g} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                        <Td>{pct(r.g, 1)}</Td>
                        <Td className="text-right tabular-nums">{pct(r.irr, 1)}</Td>
                        <Td className="text-right tabular-nums">{r.em.toFixed(2)}x</Td>
                        <Td className="text-right tabular-nums">{usd(r.npv)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </SmallTable>
              </TableShell>
            </Panel>

            <Panel title="Expense Inflation Sensitivity">
              <TableShell>
                <SmallTable>
                  <thead className="sticky top-0 bg-white/95 backdrop-blur">
                    <tr>
                      <Th>Inflation</Th>
                      <Th className="text-right">IRR</Th>
                      <Th className="text-right">EM</Th>
                      <Th className="text-right">NPV</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {inflationSensitivity.map((r, idx) => (
                      <tr key={r.inf} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                        <Td>{pct(r.inf, 1)}</Td>
                        <Td className="text-right tabular-nums">{pct(r.irr, 1)}</Td>
                        <Td className="text-right tabular-nums">{r.em.toFixed(2)}x</Td>
                        <Td className="text-right tabular-nums">{usd(r.npv)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </SmallTable>
              </TableShell>
            </Panel>

            <Panel title="OPEX % Sensitivity">
              <TableShell>
                <SmallTable>
                  <thead className="sticky top-0 bg-white/95 backdrop-blur">
                    <tr>
                      <Th>OPEX %</Th>
                      <Th className="text-right">IRR</Th>
                      <Th className="text-right">EM</Th>
                      <Th className="text-right">NPV</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {opexSensitivity.map((r, idx) => (
                      <tr key={r.op} className={`border-t border-slate-100 ${idx % 2 ? "bg-slate-50/70" : ""} hover:bg-indigo-50/40 transition-colors`}>
                        <Td>{pct(r.op, 1)}</Td>
                        <Td className="text-right tabular-nums">{pct(r.irr, 1)}</Td>
                        <Td className="text-right tabular-nums">{r.em.toFixed(2)}x</Td>
                        <Td className="text-right tabular-nums">{usd(r.npv)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </SmallTable>
              </TableShell>
            </Panel>
          </div>
        </div>

        <div className="text-[11px] text-slate-500">
          Notes: All cash flows are equity-only (no debt). Year 0 is land payment at t=0; all other flows at year-end. Taxes at 10% of NOI if positive.
        </div>
      </main>
      </div>
    </div>
  );
}

// ---------- Small UI Bits ----------
const Section = ({ title, children }) => (
  <div className="mt-2">
    <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold mb-1">
      {title}
    </div>
    <div className="border border-slate-200/70 rounded-2xl p-2 bg-white/95 backdrop-blur shadow-[0_1px_6px_rgba(15,23,42,0.04)]">
      {children}
    </div>
  </div>
);

const Panel = ({ title, children }) => (
  <div className="border border-slate-200/70 rounded-2xl p-2.5 bg-white/95 backdrop-blur shadow-[0_2px_12px_rgba(15,23,42,0.05)] hover:shadow-[0_6px_20px_rgba(15,23,42,0.06)] transition-shadow">
    <div className="text-xs font-semibold mb-2 text-slate-800 tracking-tight">
      {title}
    </div>
    {children}
  </div>
);

const KpiCard = ({ label, value, tone = "indigo", icon: Icon }) => {
  const toneMap = {
    indigo: "from-indigo-500/90 to-violet-500/90",
    sky: "from-sky-500/90 to-cyan-500/90",
    violet: "from-violet-500/90 to-fuchsia-500/90",
    slate: "from-slate-400/90 to-slate-500/90",
  };
  const softMap = {
    indigo: "from-indigo-500/15 to-violet-500/15",
    sky: "from-sky-500/15 to-cyan-500/15",
    violet: "from-violet-500/15 to-fuchsia-500/15",
    slate: "from-slate-400/15 to-slate-500/15",
  };
  const grad = toneMap[tone] || toneMap.indigo;
  const softGrad = softMap[tone] || softMap.indigo;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="relative overflow-hidden border border-slate-200/70 rounded-2xl p-2.5 bg-white/98 backdrop-blur shadow-[0_2px_10px_rgba(15,23,42,0.04)] hover:shadow-[0_10px_24px_rgba(79,70,229,0.10)] transition-all duration-200 hover:-translate-y-[1px]"
    >
      <div className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${grad}`} />
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500 leading-3 tracking-tight truncate">{label}</div>
          <div className="text-sm font-semibold tabular-nums mt-0.5 tracking-tight">{value}</div>
        </div>
        {Icon && (
          <div className={`shrink-0 h-8 w-8 rounded-xl bg-gradient-to-br ${softGrad} ring-1 ring-slate-200/60 flex items-center justify-center`}>
            <Icon size={16} className="text-slate-900/70" />
          </div>
        )}
      </div>
    </motion.div>
  );
};

const Pill = ({ label }) => (
  <div className="px-2 py-0.5 rounded-full bg-slate-100/90 border border-slate-200/70 text-slate-700 tabular-nums">
    {label}
  </div>
);

const TableShell = ({ children }) => (
  <div className="rounded-xl border border-slate-200/70 overflow-hidden bg-white/90">
    {children}
  </div>
);

const SmallTable = ({ children, className = "" }) => (
  <table className={`w-full text-xs ${className}`}>{children}</table>
);

const Th = ({ children, className = "" }) => (
  <th className={`text-[11px] font-semibold text-slate-600 px-2 py-1.5 ${className}`}>{children}</th>
);

const Td = ({ children, className = "" }) => (
  <td className={`px-2 py-1.5 ${className}`}>{children}</td>
);

const KV = ({ label, value }) => (
  <div className="flex justify-between gap-2">
    <div className="text-slate-600">{label}</div>
    <div className="font-medium tabular-nums text-slate-900">{value}</div>
  </div>
);

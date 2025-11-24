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

type CashFlowRow = { year: number; cf: number };
type ConsolidatedRow = { year: number; cf: number; cum: number };
type OperatingRow = {
  year: number;
  villaRev: number;
  sportRev: number;
  gross: number;
  opex: number;
  mgmtFee: number;
  noi: number;
  tax: number;
  netCF: number;
};
type DevelopmentRow = {
  year: number;
  land: number;
  construction: number;
  contingency: number;
  totalDevCF: number;
};

interface Assumptions {
  landCost: number;
  baseConstruction: number;
  contingencyPct: number;
  villas: number;
  villaLeaseYear4: number;
  villaGrowth: number;
  occupancy: number;
  sportYear4: number;
  sportGrowth: number;
  opexPct: number;
  inflationPct: number;
  mgmtPct: number;
  taxPct: number;
  discountRate: number;
  valuationMethod: "appreciation" | "cap";
  appreciationRate: number;
  capRate: number;
  exitFeePct: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const usd = (v: number, digits = 0) =>
  v.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits,
  });

function npv(cashflows: number[], discountRate: number) {
  return cashflows.reduce(
    (acc, cf, t) => acc + cf / Math.pow(1 + discountRate, t),
    0
  );
}

function irr(cashflows: number[], guess = 0.15) {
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

function paybackYear(cashflows: number[]) {
  let cum = 0;
  for (let t = 0; t < cashflows.length; t++) {
    cum += cashflows[t];
    if (cum >= 0) return t;
  }
  return null;
}

function buildModel(a: Assumptions) {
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

  const years = Array.from({ length: 15 }, (_, i) => i);
  const constructionYears = [1, 2, 3];
  const opYears = Array.from({ length: 11 }, (_, i) => i + 4);

  const totalConstruction = baseConstruction * (1 + contingencyPct);
  const annualConstrDraw = totalConstruction / 3;
  const investedCapital = landCost + totalConstruction;

  const development: DevelopmentRow[] = [
    { year: 0, land: landCost, construction: 0, contingency: 0, totalDevCF: -landCost },
    ...constructionYears.map((y) => ({
      year: y,
      land: 0,
      construction: baseConstruction / 3,
      contingency: (baseConstruction * contingencyPct) / 3,
      totalDevCF: -annualConstrDraw,
    })),
  ];

  const operating: OperatingRow[] = [];
  let prevOpex = 0;

  for (let i = 0; i < opYears.length; i++) {
    const year = opYears[i];
    const t = year - 4;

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

    operating.push({ year, villaRev, sportRev, gross, opex, mgmtFee, noi, tax, netCF });
  }

  const noiY14 = operating[operating.length - 1].noi;
  let exitGross = 0;

  if (valuationMethod === "appreciation") {
    exitGross = investedCapital * Math.pow(1 + appreciationRate, 14);
  } else {
    exitGross = noiY14 / capRate;
  }

  const exitNet = exitGross * (1 - exitFeePct);

  const consolidated: ConsolidatedRow[] = years.map((y) => {
    if (y === 0) return { year: y, cf: -landCost, cum: 0 };
    if (constructionYears.includes(y))
      return { year: y, cf: -annualConstrDraw, cum: 0 };
    const op = operating.find((o) => o.year === y);
    const cf = op ? op.netCF : 0;
    return { year: y, cf: y === 14 ? cf + exitNet : cf, cum: 0 };
  });

  const cfs = consolidated.map((d) => d.cf);
  const irrVal = irr(cfs);
  const npvVal = npv(cfs, discountRate);
  const totalPos = cfs.filter((x) => x > 0).reduce((aa, bb) => aa + bb, 0);
  const totalNeg = cfs.filter((x) => x < 0).reduce((aa, bb) => aa + bb, 0);
  const equityMultiple = totalPos / Math.abs(totalNeg || 1);
  const pb = paybackYear(cfs);

  let cum = 0;
  consolidated.forEach((d) => (d.cum = (cum += d.cf)));

  return {
    investedCapital,
    development,
    operating,
    consolidated,
    exitGross,
    exitNet,
    irrVal,
    npvVal,
    equityMultiple,
    payback: pb,
  };
}

export default function KabaDevelopmentDashboard() {
  const landCost = 6_000_000;
  const baseConstruction = 6_000_000;
  const villas = 12;
  const villaLeaseYear4 = 100_000;
  const sportYear4 = 10_000;

  const [contingencyPct, setContingencyPct] = useState(0.05);
  const [discountRate, setDiscountRate] = useState(0.1);
  const [exitFeePct, setExitFeePct] = useState(0.02);
  const [villaGrowth, setVillaGrowth] = useState(0.05);
  const [sportGrowth, setSportGrowth] = useState(0.2);
  const [occupancy, setOccupancy] = useState(1.0);
  const [opexPct, setOpexPct] = useState(0.2);
  const [inflationPct, setInflationPct] = useState(0.04);
  const [mgmtPct, setMgmtPct] = useState(0.15);
  const [valuationMethod, setValuationMethod] =
    useState<"appreciation" | "cap">("appreciation");
  const [appreciationRate, setAppreciationRate] = useState(0.05);
  const [capRate, setCapRate] = useState(0.1);

  const assumptions: Assumptions = {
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

  return (
    <div className="w-full h-screen overflow-hidden bg-white">
      WORKING — TSX TYPE-SAFE KABA DASHBOARD
      <div>{usd(model.investedCapital)}</div>
    </div>
  );
}


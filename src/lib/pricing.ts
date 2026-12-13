import type { JobData, PricingSnapshot, Shop } from "./types";

/** Money is computed in whole cents to avoid floating-point drift (0.1 + 0.2 !== 0.3). */
const cents = (dollars: number) => Math.round((Number(dollars) || 0) * 100);
const pct = (amountCents: number, percent: number) => Math.round((amountCents * (Number(percent) || 0)) / 100);

export function snapshotPricing(shop: Shop, customerRate: number | null | undefined): PricingSnapshot {
  return {
    laborRate: Number(customerRate ?? shop.default_labor_rate) || 0,
    partsMarkupPct: Number(shop.parts_markup_pct) || 0,
    suppliesPct: Number(shop.shop_supplies_pct) || 0,
    suppliesCap: shop.shop_supplies_cap == null ? null : Number(shop.shop_supplies_cap),
    taxRatePct: Number(shop.tax_rate_pct) || 0,
    taxParts: !!shop.tax_parts,
    taxLabor: !!shop.tax_labor,
  };
}

export interface Totals {
  laborHours: number;
  labor: number;
  partsCost: number;
  parts: number;
  supplies: number;
  taxable: number;
  tax: number;
  total: number;
  lines: {
    labor: { id: string; description: string; hours: number; amount: number }[];
    parts: { id: string; name: string; qty: number; unitPrice: number; amount: number }[];
  };
}

export function computeTotals(data: Pick<JobData, "labor" | "parts" | "pricing">): Totals {
  const p = data.pricing;
  const rateC = cents(p.laborRate);

  const laborLines = data.labor
    .filter((l) => Number(l.hours) > 0)
    .map((l) => ({
      id: l.id,
      description: l.description,
      hours: Number(l.hours),
      amountC: Math.round(Number(l.hours) * rateC),
    }));
  const laborC = laborLines.reduce((s, l) => s + l.amountC, 0);
  const laborHours = laborLines.reduce((s, l) => s + l.hours, 0);

  const partLines = data.parts
    .filter((x) => x.name.trim() && Number(x.qty) > 0)
    .map((x) => {
      const unitC = cents(x.costEach) + pct(cents(x.costEach), p.partsMarkupPct);
      return { id: x.id, name: x.name, qty: Number(x.qty), unitC, amountC: unitC * Number(x.qty), costC: cents(x.costEach) * Number(x.qty) };
    });
  const partsC = partLines.reduce((s, x) => s + x.amountC, 0);
  const partsCostC = partLines.reduce((s, x) => s + x.costC, 0);

  let suppliesC = pct(laborC, p.suppliesPct);
  if (p.suppliesCap != null) suppliesC = Math.min(suppliesC, cents(p.suppliesCap));

  const taxableC = (p.taxParts ? partsC : 0) + (p.taxLabor ? laborC + suppliesC : 0);
  const taxC = pct(taxableC, p.taxRatePct);

  const d = (c: number) => c / 100;
  return {
    laborHours: Math.round(laborHours * 100) / 100,
    labor: d(laborC),
    partsCost: d(partsCostC),
    parts: d(partsC),
    supplies: d(suppliesC),
    taxable: d(taxableC),
    tax: d(taxC),
    total: d(laborC + partsC + suppliesC + taxC),
    lines: {
      labor: laborLines.map((l) => ({ id: l.id, description: l.description, hours: l.hours, amount: d(l.amountC) })),
      parts: partLines.map((x) => ({ id: x.id, name: x.name, qty: x.qty, unitPrice: d(x.unitC), amount: d(x.amountC) })),
    },
  };
}

export const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

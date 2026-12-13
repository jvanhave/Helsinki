import { describe, expect, it } from "vitest";
import { computeTotals } from "./pricing";
import { checkVin, normalizeVin, vinCheckDigit, vinModelYear } from "./vin";
import { boardTab, dotDue, gateErrors, reviewWarnings } from "./workflow";
import { merge3 } from "./merge";
import { compileInvoiceText, polish } from "./writeup";
import { newJobData, normalizeJob } from "./job";
import type { Job, PricingSnapshot } from "./types";

const pricing: PricingSnapshot = {
  laborRate: 125, partsMarkupPct: 20, suppliesPct: 10, suppliesCap: null,
  taxRatePct: 0, taxParts: true, taxLabor: false,
};

describe("pricing", () => {
  it("matches the original app's rules: parts +20 %, supplies 10 % of labor", () => {
    const t = computeTotals({
      pricing,
      labor: [{ id: "l", refId: null, kind: "general", description: "", hours: 1.5, tech: "" }],
      parts: [{ id: "p", name: "Filter", partNumber: "", qty: 2, costEach: 10.1, complaintId: null }],
    });
    expect(t.labor).toBe(187.5);
    expect(t.parts).toBe(24.24); // 10.10 * 1.2 = 12.12 each
    expect(t.supplies).toBe(18.75);
    expect(t.total).toBe(230.49);
  });

  it("applies the supplies cap and tax settings", () => {
    const t = computeTotals({
      pricing: { ...pricing, suppliesCap: 15, taxRatePct: 8.25, taxLabor: true },
      labor: [{ id: "l", refId: null, kind: "general", description: "", hours: 2, tech: "" }],
      parts: [{ id: "p", name: "Hose", partNumber: "", qty: 1, costEach: 100, complaintId: null }],
    });
    expect(t.supplies).toBe(15);
    expect(t.taxable).toBe(120 + 250 + 15);
    expect(t.tax).toBe(31.76);
    expect(t.total).toBe(250 + 120 + 15 + 31.76);
  });

  it("ignores blank part rows and zero-hour labor", () => {
    const t = computeTotals({
      pricing,
      labor: [{ id: "l", refId: null, kind: "general", description: "", hours: 0, tech: "" }],
      parts: [{ id: "p", name: " ", partNumber: "", qty: 1, costEach: 50, complaintId: null }],
    });
    expect(t.total).toBe(0);
  });
});

describe("VIN", () => {
  it("validates check digits", () => {
    expect(vinCheckDigit("1M8GDM9AXKP042788")).toBe("X");
    expect(checkVin("1M8GDM9AXKP042788")?.ok).toBe(true);
    expect(checkVin("1M8GDM9A1KP042788")?.ok).toBe(false);
  });
  it("normalizes scanner and typing noise", () => {
    expect(normalizeVin(" vin: 1m8gdm9axkp-042788 ")).toBe("1M8GDM9AXKP042788");
    expect(normalizeVin("1M8GDM9AXKPO42788")).toBe("1M8GDM9AXKP042788");
  });
  it("warns on short VINs instead of rejecting", () => {
    const r = checkVin("12345");
    expect(r && !r.ok && r.warning).toMatch(/5 of 17/);
  });
  it("reads model year", () => {
    expect(vinModelYear("1FUJGLDR5CLBP8834")).toBe(2012);
  });
});

const job = (over: Partial<Job> = {}): Job =>
  normalizeJob({
    id: "j", shop_id: "s", number: 1, status: "open", customer_id: null, vehicle_id: null,
    data: newJobData({ pricing, signatureRequired: false }), version: 1, invoice_number: null,
    created_by: null, created_at: "", updated_at: "", completed_at: null, invoiced_at: null, deleted_at: null,
    ...over,
  });

describe("workflow gates", () => {
  it("lists what is missing for Completed and Invoiced", () => {
    const j = job();
    expect(gateErrors(j, "completed")).toEqual(["VIN", "Mileage"]);
    j.data.unit.vin = "x"; j.data.unit.mileage = "1";
    expect(gateErrors(j, "completed")).toEqual([]);
    expect(gateErrors(j, "invoiced")).toEqual(["Invoice number"]);
  });
  it("uses unit-appropriate meter rules", () => {
    const j = job();
    j.data.unit.unitType = "reefer";
    expect(gateErrors(j, "completed")).toContain("Engine hours");
    j.data.unit.unitType = "trailer";
    expect(gateErrors(j, "completed")).toEqual(["VIN"]);
  });
  it("auto-files invoiced jobs after the shop's window", () => {
    const now = Date.parse("2026-12-31T00:00:00Z");
    expect(boardTab({ status: "invoiced", invoiced_at: "2026-12-20T00:00:00Z" }, 30, now)).toBe("invoiced");
    expect(boardTab({ status: "invoiced", invoiced_at: "2026-11-01T00:00:00Z" }, 30, now)).toBe("filed");
  });
  it("computes DOT due dates 12 months out", () => {
    const r = dotDue("2026-01-15", new Date("2026-12-31T00:00:00"));
    expect(r!.due.getFullYear()).toBe(2027);
    expect(r!.daysLeft).toBe(15);
  });
  it("warns about complaints without corrections or labor", () => {
    const j = job();
    j.data.complaints[0].text = "Air leak";
    expect(reviewWarnings(j.data)).toEqual(expect.arrayContaining(["Complaint 1 has no correction", "Complaint 1 has no labor time"]));
  });
});

describe("three-way merge", () => {
  const base = { notes: "", unit: { vin: "", mileage: "" }, parts: [{ id: "a", name: "A", qty: 1 }] };

  it("keeps non-overlapping edits from both devices", () => {
    const mine = { ...base, unit: { vin: "VIN1", mileage: "" } };
    const theirs = { ...base, unit: { vin: "", mileage: "5000" } };
    const r = merge3(base, mine, theirs);
    expect(r.merged.unit).toEqual({ vin: "VIN1", mileage: "5000" });
    expect(r.conflicts).toEqual([]);
  });
  it("merges list items by id: both added parts survive", () => {
    const mine = { ...base, parts: [...base.parts, { id: "b", name: "B", qty: 1 }] };
    const theirs = { ...base, parts: [...base.parts, { id: "c", name: "C", qty: 1 }] };
    expect(merge3(base, mine, theirs).merged.parts.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
  it("honours a deletion on one side when the other side didn't touch the item", () => {
    const mine = { ...base, parts: [] };
    expect(merge3(base, mine, base).merged.parts).toEqual([]);
    expect(merge3(base, base, mine).merged.parts).toEqual([]);
  });
  it("keeps an edit over a concurrent delete", () => {
    const mine = { ...base, parts: [{ id: "a", name: "A", qty: 3 }] };
    const theirs = { ...base, parts: [] };
    expect(merge3(base, mine, theirs).merged.parts).toEqual([{ id: "a", name: "A", qty: 3 }]);
  });
  it("reports true conflicts and keeps the device's value", () => {
    const r = merge3(base, { ...base, notes: "mine" }, { ...base, notes: "theirs" });
    expect(r.merged.notes).toBe("mine");
    expect(r.conflicts).toEqual(["notes"]);
  });
});

describe("write-up", () => {
  it("expands shop shorthand into sentences", () => {
    expect(polish("r&r ds brk chamber, ckd ok")).toBe("Removed and replaced driver side brake chamber, checked operating normally.");
  });
  it("compiles complaint / cause / correction with parts", () => {
    const d = job().data;
    d.complaints[0] = { id: "c1", text: "air leak at rear", cause: "chafed air line", correction: "repl air line" };
    d.parts = [{ id: "p", name: "Air line 3/8", partNumber: "", qty: 2, costEach: 5, complaintId: "c1" }];
    expect(compileInvoiceText(d)).toBe(
      "Customer states air leak at rear. Found chafed air line. Replaced air line. Parts: 2 × Air line 3/8.",
    );
  });
});

import type { CheckItem, Complaint, Job, JobData, PricingSnapshot, UnitType } from "./types";

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));

export const emptyComplaint = (): Complaint => ({ id: uid(), text: "", cause: "", correction: "" });

export const INSPECTION_ITEMS: Record<UnitType, string[]> = {
  truck: ["Lights & reflectors", "Tires & wheels", "Brakes & air system", "Steering", "Suspension", "Fluid leaks", "Exhaust", "Coupling / fifth wheel"],
  trailer: ["Lights & reflectors", "Tires & wheels", "Brakes & air lines", "Suspension", "Doors & hinges", "Frame & crossmembers", "Landing gear", "Mud flaps"],
  reefer: ["Unit runs & holds setpoint", "Belts & hoses", "Fluid levels", "Fuel leaks", "Air chute / bulkhead", "Defrost cycle"],
  other: [],
};

export const checklistFor = (t: UnitType): CheckItem[] =>
  INSPECTION_ITEMS[t].map((label) => ({ id: uid(), label, status: "unchecked", note: "" }));

export function newJobData(opts: { pricing: PricingSnapshot; signatureRequired: boolean; unitType?: UnitType }): JobData {
  return {
    customerName: "",
    unit: { unitNumber: "", trailerUnitNumber: "", unitType: opts.unitType ?? "truck", vin: "", year: "", make: "", model: "", mileage: "" },
    driver: { name: "", phone: "" },
    location: "",
    referenceNumber: "",
    complaints: [emptyComplaint()],
    labor: [],
    parts: [],
    checklist: [],
    recommendations: "",
    notes: "",
    signature: { required: opts.signatureRequired, path: "", signerName: "", signedAt: "" },
    pricing: opts.pricing,
    timer: { startedAt: null, seconds: 0 },
  };
}

/** Fill any fields missing from older/partial records so the editor never crashes. */
export function normalizeJob(j: Job): Job {
  const base = newJobData({
    pricing: { laborRate: 0, partsMarkupPct: 0, suppliesPct: 0, suppliesCap: null, taxRatePct: 0, taxParts: false, taxLabor: false },
    signatureRequired: false,
  });
  const d = (j.data ?? {}) as Partial<JobData>;
  return {
    ...j,
    data: {
      ...base,
      ...d,
      unit: { ...base.unit, ...(d.unit ?? {}) },
      driver: { ...base.driver, ...(d.driver ?? {}) },
      signature: { ...base.signature, ...(d.signature ?? {}) },
      pricing: { ...base.pricing, ...(d.pricing ?? {}) },
      timer: { ...base.timer, ...(d.timer ?? {}) },
      complaints: d.complaints ?? [],
      labor: d.labor ?? [],
      parts: d.parts ?? [],
      checklist: d.checklist ?? [],
    },
  };
}

export function jobTitle(j: Pick<Job, "data" | "number">) {
  const u = j.data.unit;
  return [j.data.customerName || "No customer", u.unitNumber && `#${u.unitNumber}`].filter(Boolean).join(" · ");
}

export function searchText(j: Job): string {
  const d = j.data;
  return [
    j.number, j.invoice_number, d.customerName, d.unit.unitNumber, d.unit.trailerUnitNumber, d.unit.vin,
    d.unit.make, d.unit.model, d.unit.year, d.driver.name, d.driver.phone, d.referenceNumber, d.location,
    ...d.complaints.map((c) => c.text), ...d.labor.map((l) => l.tech),
  ].filter(Boolean).join(" ").toLowerCase();
}

export function timerSeconds(t: JobData["timer"], now = Date.now()) {
  return t.seconds + (t.startedAt ? Math.max(0, Math.floor((now - Date.parse(t.startedAt)) / 1000)) : 0);
}

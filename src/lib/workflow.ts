import type { Job, JobData, JobStatus } from "./types";

// Mirrors public.job_gate_errors() in the database. The UI uses this to show what is
// missing *before* the tech taps the button; the database re-checks on save.

export function mileageLabel(unitType: JobData["unit"]["unitType"]) {
  return unitType === "reefer" ? "Engine hours" : unitType === "trailer" ? "Hub miles" : "Mileage";
}

export function mileageRequired(unitType: JobData["unit"]["unitType"]) {
  return unitType === "truck" || unitType === "reefer";
}

export function gateErrors(job: Pick<Job, "data" | "invoice_number">, target: JobStatus): string[] {
  const errs: string[] = [];
  const d = job.data;
  if (target === "completed" || target === "invoiced") {
    if (!d.unit.vin.trim()) errs.push("VIN");
    if (mileageRequired(d.unit.unitType) && !d.unit.mileage.trim()) errs.push(mileageLabel(d.unit.unitType));
    if (d.signature.required && !d.signature.path) errs.push("Customer signature");
  }
  if (target === "invoiced" && !(job.invoice_number ?? "").trim()) errs.push("Invoice number");
  return errs;
}

/** Soft warnings: things a reviewer would flag but that don't block the workflow. */
export function reviewWarnings(d: JobData): string[] {
  const w: string[] = [];
  const hasWork = d.labor.some((l) => l.hours > 0);
  if (!hasWork) w.push("No labor hours recorded");
  d.complaints.forEach((c, i) => {
    if (c.text.trim() && !c.correction.trim()) w.push(`Complaint ${i + 1} has no correction`);
    if (c.text.trim() && !d.labor.some((l) => l.refId === c.id && l.hours > 0))
      w.push(`Complaint ${i + 1} has no labor time`);
  });
  if (d.checklist.some((c) => c.status === "unchecked")) w.push("Checklist items left unchecked");
  if (d.timer.startedAt) w.push("Timer is still running");
  return w;
}

export type BoardTab = "open" | "completed" | "invoiced" | "filed";

/** Invoiced jobs older than the shop's auto-file window move to the Filed tab. */
export function boardTab(job: Pick<Job, "status" | "invoiced_at">, autoFileDays: number, now = Date.now()): BoardTab {
  if (job.status !== "invoiced") return job.status;
  const t = job.invoiced_at ? Date.parse(job.invoiced_at) : NaN;
  return Number.isFinite(t) && now - t > autoFileDays * 86_400_000 ? "filed" : "invoiced";
}

/** DOT periodic inspection is valid for 12 months (49 CFR 396.17(c)). */
export function dotDue(inspectedOn: string | null, now = new Date()): { due: Date; daysLeft: number } | null {
  if (!inspectedOn) return null;
  const d = new Date(inspectedOn + "T00:00:00");
  if (Number.isNaN(d.getTime())) return null;
  const due = new Date(d);
  due.setFullYear(due.getFullYear() + 1);
  return { due, daysLeft: Math.ceil((due.getTime() - now.getTime()) / 86_400_000) };
}

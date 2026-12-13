"use client";
// Keeps the Customers & units list in step with what techs type on jobs, so the next job
// for the same unit is one tap. Runs only when online; failures are harmless (the job
// keeps its own copy of the customer/unit details).

import { sb } from "./supabase";
import type { Customer, Job, ServicePreset, Vehicle } from "./types";

const norm = (s: string) => s.trim().toLowerCase();

export async function linkRecords(job: Job, ctx: { customers: Customer[]; vehicles: Vehicle[]; presets: ServicePreset[] }): Promise<Partial<Job> | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const db = sb();
  const d = job.data;
  const patch: Partial<Job> = {};
  let customerId = job.customer_id;

  if (!customerId && d.customerName.trim()) {
    const hit = ctx.customers.find((c) => norm(c.name) === norm(d.customerName));
    if (hit) customerId = hit.id;
    else {
      const { data } = await db.from("customers").insert({ shop_id: job.shop_id, name: d.customerName.trim() }).select().single();
      if (data) customerId = (data as Customer).id;
      else {
        // Another device created it first (unique name per shop): look it up.
        const { data: found } = await db.from("customers").select("id").eq("shop_id", job.shop_id).ilike("name", d.customerName.trim()).is("deleted_at", null).maybeSingle();
        customerId = (found as { id: string } | null)?.id ?? null;
      }
    }
    if (customerId) patch.customer_id = customerId;
  }

  const u = d.unit;
  let vehicleId = job.vehicle_id;
  if (!vehicleId && (u.vin.trim() || u.unitNumber.trim())) {
    const hit = ctx.vehicles.find(
      (v) => (u.vin.trim() && v.vin === u.vin.trim()) ||
        (u.unitNumber.trim() && norm(v.unit_number) === norm(u.unitNumber) && v.customer_id === customerId),
    );
    if (hit) vehicleId = hit.id;
    else {
      const { data } = await db.from("vehicles").insert({
        shop_id: job.shop_id, customer_id: customerId, unit_number: u.unitNumber.trim(), unit_type: u.unitType,
        vin: u.vin.trim(), year: u.year, make: u.make, model: u.model, last_mileage: u.mileage,
      }).select().single();
      if (data) vehicleId = (data as Vehicle).id;
    }
    if (vehicleId) patch.vehicle_id = vehicleId;
  }

  // Keep the unit record current: details first entered on this job, latest meter reading,
  // and the DOT inspection date when a completed job included the DOT inspection preset.
  if (vehicleId) {
    const v = ctx.vehicles.find((x) => x.id === vehicleId);
    const upd: Partial<Vehicle> = {};
    if (v) {
      if (!v.vin && u.vin) upd.vin = u.vin;
      if (!v.year && u.year) upd.year = u.year;
      if (!v.make && u.make) upd.make = u.make;
      if (!v.model && u.model) upd.model = u.model;
      if (u.mileage && u.mileage !== v.last_mileage) upd.last_mileage = u.mileage;
      if (!v.customer_id && customerId) upd.customer_id = customerId;
    }
    const dotPreset = ctx.presets.find((p) => /\bDOT\b/i.test(p.label));
    if (job.status !== "open" && dotPreset && d.labor.some((l) => l.kind === "service" && l.refId === dotPreset.id)) {
      upd.dot_inspected_on = (job.completed_at ?? new Date().toISOString()).slice(0, 10);
    }
    if (Object.keys(upd).length) await db.from("vehicles").update(upd).eq("id", vehicleId);
  }

  return Object.keys(patch).length ? patch : null;
}

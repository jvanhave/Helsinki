"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Shell } from "@/components/Shell";
import { useApp } from "@/components/AppProvider";
import { Field, NumField, VinField } from "@/components/fields";
import { Icon, Modal, fmtDate, go, useJobs } from "@/components/ui";
import { sb } from "@/lib/supabase";
import { jobStore } from "@/lib/store";
import { newJobData, uid } from "@/lib/job";
import { money, snapshotPricing } from "@/lib/pricing";
import { dotDue } from "@/lib/workflow";
import type { Customer, Job, UnitType, Vehicle } from "@/lib/types";

export default function CustomersPage() {
  return (
    <Shell title="Customers & units">
      <Inner />
    </Shell>
  );
}

function Inner() {
  const app = useApp();
  const router = useRouter();
  const { jobs } = useJobs();
  const [q, setQ] = useState("");
  const [editC, setEditC] = useState<Partial<Customer> | null>(null);
  const [editV, setEditV] = useState<Partial<Vehicle> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const shop = app.shop!;

  const dueSoon = useMemo(
    () => app.vehicles
      .map((v) => ({ v, due: dotDue(v.dot_inspected_on) }))
      .filter((x) => x.due && x.due.daysLeft <= 45)
      .sort((a, b) => a.due!.daysLeft - b.due!.daysLeft),
    [app.vehicles],
  );

  const t = q.trim().toLowerCase();
  const list = app.customers.filter((c) => {
    if (!t) return true;
    if (c.name.toLowerCase().includes(t)) return true;
    return app.vehicles.some((v) => v.customer_id === c.id && (v.unit_number.toLowerCase().includes(t) || v.vin.toLowerCase().includes(t)));
  });
  const orphanUnits = app.vehicles.filter((v) => !v.customer_id);

  const jobsFor = (vid: string) => jobs.filter((j) => j.vehicle_id === vid);

  const startJob = (v: Vehicle) => {
    const c = app.customers.find((x) => x.id === v.customer_id);
    const id = uid();
    const data = newJobData({ pricing: snapshotPricing(shop, c?.labor_rate), signatureRequired: shop.signature_default, unitType: v.unit_type });
    data.customerName = c?.name ?? "";
    Object.assign(data.unit, { unitNumber: v.unit_number, vin: v.vin, year: v.year, make: v.make, model: v.model });
    const job: Job = {
      id, shop_id: shop.id, number: null, status: "open", customer_id: c?.id ?? null, vehicle_id: v.id, data,
      version: 0, invoice_number: null, created_by: app.session!.user.id, created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), completed_at: null, invoiced_at: null, deleted_at: null,
    };
    void jobStore.save(job);
    go(router, `/job?id=${id}`);
  };

  const unitRow = (v: Vehicle) => {
    const due = dotDue(v.dot_inspected_on);
    const n = jobsFor(v.id).length;
    return (
      <div key={v.id} className="lineitem">
        <div className="row">
          <div className="grow">
            <b>Unit {v.unit_number || "(no #)"}</b> <span className="muted small">{v.unit_type}</span>
            <div className="small muted">
              {[v.year, v.make, v.model].filter(Boolean).join(" ")}
              {v.vin && ` · VIN ${v.vin}`}
              {v.last_mileage && ` · ${Number(v.last_mileage.replace(/,/g, "")).toLocaleString()} ${v.unit_type === "reefer" ? "hr" : "mi"}`}
            </div>
            <div className="small muted">{n} job{n === 1 ? "" : "s"}</div>
          </div>
          {due && <span className={`pill ${due.daysLeft < 0 ? "bad" : due.daysLeft <= 45 ? "warn" : "completed"}`}>DOT {due.daysLeft < 0 ? "overdue" : `due ${fmtDate(due.due.toISOString())}`}</span>}
        </div>
        <div className="row">
          <button className="btn sm primary" onClick={() => startJob(v)}><Icon.plus /> New job</button>
          <button className="btn sm" onClick={() => setEditV(v)}>Edit unit</button>
        </div>
      </div>
    );
  };

  return (
    <>
      {dueSoon.length > 0 && (
        <section className="card">
          <h2>DOT inspections due</h2>
          <p className="muted small">Annual inspections expire 12 months after the last one (49 CFR 396.17). Dates update when a job with the DOT inspection service is completed.</p>
          {dueSoon.map(({ v, due }) => {
            const c = app.customers.find((x) => x.id === v.customer_id);
            return (
              <div key={v.id} className="row">
                <span className="grow">{c?.name ?? "No customer"} · Unit {v.unit_number}</span>
                <span className={`pill ${due!.daysLeft < 0 ? "bad" : "warn"}`}>{due!.daysLeft < 0 ? `${-due!.daysLeft} days overdue` : `${due!.daysLeft} days`}</span>
                <button className="btn sm" onClick={() => startJob(v)}>Start job</button>
              </div>
            );
          })}
        </section>
      )}

      <div className="row">
        <input className="grow" style={{ flex: 1 }} type="search" placeholder="Search customer, unit #, VIN" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <button className="btn primary" onClick={() => setEditC({ name: "" })}><Icon.plus /> Customer</button>
      </div>

      {list.map((c) => {
        const units = app.vehicles.filter((v) => v.customer_id === c.id);
        const expanded = open === c.id || !!t;
        return (
          <section key={c.id} className="card">
            <header>
              <button className="btn ghost" style={{ padding: 0, justifyContent: "flex-start", flex: 1 }} aria-expanded={expanded} onClick={() => setOpen(expanded && !t ? null : c.id)}>
                <span style={{ textAlign: "left" }}>
                  <b>{c.name}</b>
                  <span className="small muted" style={{ display: "block", fontWeight: 400 }}>
                    {units.length} unit{units.length === 1 ? "" : "s"}
                    {c.labor_rate != null && ` · ${money(Number(c.labor_rate))}/hr`}
                    {c.phone && ` · ${c.phone}`}
                  </span>
                </span>
              </button>
              <button className="btn sm" onClick={() => setEditC(c)}>Edit</button>
            </header>
            {expanded && (
              <div className="stack">
                {units.map(unitRow)}
                <button className="btn sm" onClick={() => setEditV({ customer_id: c.id, unit_type: "truck" })}><Icon.plus /> Add unit</button>
              </div>
            )}
          </section>
        );
      })}
      {!list.length && <div className="empty"><b>No customers yet</b>Customers and units are saved automatically from jobs, or add them here.</div>}

      {orphanUnits.length > 0 && !t && (
        <section className="card">
          <h2>Units without a customer</h2>
          {orphanUnits.map(unitRow)}
        </section>
      )}

      {editC && <CustomerEditor c={editC} onClose={() => setEditC(null)} />}
      {editV && <UnitEditor v={editV} onClose={() => setEditV(null)} />}
    </>
  );
}

function CustomerEditor({ c, onClose }: { c: Partial<Customer>; onClose: () => void }) {
  const app = useApp();
  const [f, setF] = useState({ name: c.name ?? "", phone: c.phone ?? "", email: c.email ?? "", notes: c.notes ?? "", rate: c.labor_rate ?? null as number | null });
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const row = { name: f.name.trim(), phone: f.phone, email: f.email, notes: f.notes, ...(app.isAdmin ? { labor_rate: f.rate } : {}) };
    const r = c.id
      ? await sb().from("customers").update(row).eq("id", c.id)
      : await sb().from("customers").insert({ ...row, shop_id: app.shop!.id });
    if (r.error) return setErr(r.error.message.includes("customers_shop_name_uniq") ? "A customer with that name already exists." : r.error.message);
    await app.reloadShopData();
    onClose();
  };
  const archive = async () => {
    if (!c.id || !confirm(`Archive ${c.name}? Their past jobs are kept.`)) return;
    await sb().from("customers").update({ deleted_at: new Date().toISOString() }).eq("id", c.id);
    await app.reloadShopData();
    onClose();
  };
  return (
    <Modal title={c.id ? "Edit customer" : "New customer"} onClose={onClose}>
      <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      <div className="grid2">
        <Field label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Field label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      </div>
      {app.isAdmin ? (
        <div className="stack">
          <label className="check"><input type="checkbox" checked={f.rate !== null} onChange={(e) => setF({ ...f, rate: e.target.checked ? Number(app.shop!.default_labor_rate) : null })} /> Custom labor rate</label>
          {f.rate !== null && <NumField label="Labor rate $/hr" step="0.01" value={f.rate} onChange={(n) => setF({ ...f, rate: n })} />}
          {f.rate === null && <p className="small muted">Uses the shop rate ({money(Number(app.shop!.default_labor_rate))}/hr).</p>}
        </div>
      ) : <p className="small muted">Labor rates are set by an admin.</p>}
      <label className="field">Notes<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      {err && <div className="banner bad">{err}</div>}
      <div className="row">
        <button className="btn primary grow" disabled={!f.name.trim()} onClick={save}>Save</button>
        {c.id && app.isAdmin && <button className="btn danger" onClick={archive}>Archive</button>}
      </div>
    </Modal>
  );
}

function UnitEditor({ v, onClose }: { v: Partial<Vehicle>; onClose: () => void }) {
  const app = useApp();
  const [f, setF] = useState({
    customer_id: v.customer_id ?? "", unit_number: v.unit_number ?? "", unit_type: (v.unit_type ?? "truck") as UnitType,
    vin: v.vin ?? "", year: v.year ?? "", make: v.make ?? "", model: v.model ?? "", dot_inspected_on: v.dot_inspected_on ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const row = { ...f, customer_id: f.customer_id || null, dot_inspected_on: f.dot_inspected_on || null };
    const r = v.id ? await sb().from("vehicles").update(row).eq("id", v.id) : await sb().from("vehicles").insert({ ...row, shop_id: app.shop!.id });
    if (r.error) return setErr(r.error.message);
    await app.reloadShopData();
    onClose();
  };
  const archive = async () => {
    if (!v.id || !confirm("Archive this unit? Past jobs are kept.")) return;
    await sb().from("vehicles").update({ deleted_at: new Date().toISOString() }).eq("id", v.id);
    await app.reloadShopData();
    onClose();
  };
  return (
    <Modal title={v.id ? "Edit unit" : "New unit"} onClose={onClose}>
      <label className="field">Customer
        <select value={f.customer_id} onChange={(e) => setF({ ...f, customer_id: e.target.value })}>
          <option value="">No customer</option>
          {app.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="grid2">
        <Field label="Unit #" value={f.unit_number} onChange={(e) => setF({ ...f, unit_number: e.target.value })} />
        <label className="field">Type
          <select value={f.unit_type} onChange={(e) => setF({ ...f, unit_type: e.target.value as UnitType })}>
            {["truck", "trailer", "reefer", "other"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </div>
      <VinField value={f.vin} onChange={(vin) => setF((x) => ({ ...x, vin }))}
        onDecoded={(d) => setF((x) => ({ ...x, year: x.year || d.year, make: x.make || d.make, model: x.model || d.model }))} />
      <div className="grid3">
        <Field label="Year" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} />
        <Field label="Make" value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} />
        <Field label="Model" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
      </div>
      <Field label="Last DOT inspection" type="date" value={f.dot_inspected_on} onChange={(e) => setF({ ...f, dot_inspected_on: e.target.value })} />
      {err && <div className="banner bad">{err}</div>}
      <div className="row">
        <button className="btn primary grow" onClick={save}>Save</button>
        {v.id && app.isAdmin && <button className="btn danger" onClick={archive}>Archive</button>}
      </div>
    </Modal>
  );
}

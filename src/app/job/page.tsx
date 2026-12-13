"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "@/components/Shell";
import { useApp } from "@/components/AppProvider";
import { DictateArea, Field, NumField, VinField } from "@/components/fields";
import { PhotoSection, SignaturePad, useFileUrl } from "@/components/media";
import { Icon, Toast, fmtDate, go, useJobs, useOnline } from "@/components/ui";
import { jobStore } from "@/lib/store";
import { checklistFor, emptyComplaint, normalizeJob, timerSeconds, uid } from "@/lib/job";
import { computeTotals, money } from "@/lib/pricing";
import { compileInvoiceText } from "@/lib/writeup";
import { gateErrors, mileageLabel, mileageRequired, reviewWarnings } from "@/lib/workflow";
import { linkRecords } from "@/lib/records";
import { pendingBlob, queueFile, signedUrl } from "@/lib/files";
import type { Customer, Job, JobData, UnitType, Vehicle } from "@/lib/types";

export default function JobPage() {
  return (
    <Suspense>
      <JobRoute />
    </Suspense>
  );
}

function JobRoute() {
  const id = useSearchParams().get("id") ?? "";
  const { jobs, loaded } = useJobs();
  const job = jobs.find((j) => j.id === id) ?? null;
  return (
    <Shell back="/" title={job ? (job.number ? `Job ${job.number}` : "New job") : "Job"}>
      {job ? <Editor job={job} /> : <p className="muted">{loaded ? "This job doesn't exist or was deleted." : "Loading…"}</p>}
    </Shell>
  );
}

function Editor({ job }: { job: Job }) {
  const app = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const online = useOnline();
  const entry = jobStore.entry(job.id);
  const d = job.data;
  const locked = job.status === "invoiced" && !app.isAdmin;
  const me = app.me?.display_name || app.session?.user.email || "";
  const [toast, setToast] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);

  const update = useCallback((fn: (j: Job) => void, opts?: { immediate?: boolean }) => {
    const cur = jobStore.entry(job.id)?.local ?? job;
    const next = normalizeJob(structuredClone(cur));
    fn(next);
    return jobStore.save(next, opts);
  }, [job]);
  const setData = useCallback((fn: (d: JobData) => void) => update((j) => fn(j.data)), [update]);

  // Link customer/unit records when leaving the job (online only).
  const ctxRef = useRef({ customers: app.customers, vehicles: app.vehicles, presets: app.presets });
  ctxRef.current = { customers: app.customers, vehicles: app.vehicles, presets: app.presets };
  const reloadShopData = app.reloadShopData;
  const link = useCallback(async () => {
    const cur = jobStore.entry(job.id)?.local;
    if (!cur || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    const patch = await linkRecords(cur, ctxRef.current).catch(() => null);
    if (patch) await update((j) => Object.assign(j, patch));
    void reloadShopData();
  }, [job.id, update, reloadShopData]);
  // Run once when leaving the job. (Depending on `link` directly would re-run it on every
  // render; its data refresh causes a render, which made an endless loop.)
  const linkRef = useRef(link);
  linkRef.current = link;
  useEffect(() => () => void linkRef.current(), []);

  const missingComplete = gateErrors(job, "completed");
  const missingInvoice = gateErrors(job, "invoiced");

  const markCompleted = async () => {
    if (missingComplete.length) return setShowMissing(true);
    const warns = reviewWarnings(d).filter((w) => w !== "Timer is still running");
    if (warns.length && !confirm(`Mark completed anyway?\n\n• ${warns.join("\n• ")}`)) return;
    await update((j) => {
      if (j.data.timer.startedAt) {
        j.data.timer = { startedAt: null, seconds: timerSeconds(j.data.timer) };
      }
      j.status = "completed";
    }, { immediate: true });
    void link();
    setToast("Marked completed");
  };
  const markInvoiced = async () => {
    if (missingInvoice.length) return setShowMissing(true);
    await update((j) => { j.status = "invoiced"; }, { immediate: true });
    setToast("Marked invoiced");
  };
  const reopen = async () => {
    if (!confirm("Reopen this job for editing?")) return;
    await update((j) => { j.status = "open"; }, { immediate: true });
  };
  const del = async () => {
    if (!confirm("Delete this job? An admin can restore it from the board right after.")) return;
    await update((j) => { j.deleted_at = new Date().toISOString(); }, { immediate: true });
    go(router, `/?deleted=${job.id}`);
  };

  const step = job.status === "open" ? 0 : job.status === "completed" ? 1 : 2;

  return (
    <>
      <div className="stepper" aria-label="Job progress">
        {["Open", "Completed", "Invoiced"].map((s, i) => (
          <div key={s} className={`step ${i < step ? "done" : i === step ? "now" : ""}`}>{i < step ? "✓ " : ""}{s}</div>
        ))}
      </div>

      {entry?.error && (
        <div className="banner bad" role="alert">
          <span className="grow">The server didn&apos;t accept the last change: {entry.error}</span>
          <button className="btn sm" onClick={() => update(() => {})}>Retry</button>
        </div>
      )}
      {!!entry?.conflicts?.length && (
        <div className="banner warn">
          <span className="grow">Someone else edited this job at the same time. Their changes were merged in; where you both changed the same field, your version was kept ({entry.conflicts.length} field{entry.conflicts.length > 1 ? "s" : ""}). Give it a quick look.</span>
          <button className="btn sm" onClick={() => jobStore.clearConflicts(job.id)}>OK</button>
        </div>
      )}
      {locked && <div className="banner info">This job is invoiced and locked. An admin can reopen it.</div>}
      {params.get("new") && !d.customerName && <div className="banner info">Job saved on this device as you type. Start with the customer or unit number.</div>}

      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 14, minWidth: 0 }}>
        <CustomerUnit job={job} update={update} />
        <Complaints job={job} setData={setData} me={me} />
        <Services job={job} setData={setData} me={me} />
        <LaborAndTimer job={job} setData={setData} me={me} />
        <Parts job={job} setData={setData} />
        <Checklist job={job} setData={setData} />
      </fieldset>

      <PhotoSection shopId={job.shop_id} jobId={job.id} disabled={locked} canDelete={app.isAdmin} />

      <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 14, minWidth: 0 }}>
        <section className="card">
          <h2>Notes</h2>
          <DictateArea id="recs" label="Recommendations for the customer" value={d.recommendations} placeholder="e.g. Front brake shoes at 30%, replace within 10k miles"
            onChange={(v) => setData((x) => { x.recommendations = v; })} />
          <DictateArea id="notes" label="Internal notes (not on the report)" value={d.notes} rows={2}
            onChange={(v) => setData((x) => { x.notes = v; })} />
        </section>
        <Signature job={job} setData={setData} />
      </fieldset>

      <Totals job={job} />
      <Paperwork job={job} />

      {app.isAdmin && (
        <section className="card">
          <h2>Admin</h2>
          <p className="muted small">Created {fmtDate(job.created_at, true)}{job.completed_at ? ` · Completed ${fmtDate(job.completed_at, true)}` : ""}{job.invoiced_at ? ` · Invoiced ${fmtDate(job.invoiced_at, true)}` : ""}</p>
          <div className="row">
            {job.status === "invoiced" && <button className="btn" onClick={reopen}>Reopen job</button>}
            <button className="btn danger" onClick={del}>Delete job</button>
          </div>
        </section>
      )}

      <div className="actionbar">
        {showMissing && (job.status === "open" ? missingComplete : missingInvoice).length > 0 && (
          <div className="banner warn" role="alert">Still needed: {(job.status === "open" ? missingComplete : missingInvoice).join(", ")}</div>
        )}
        {job.status === "open" && (
          <button className="btn primary block" onClick={markCompleted}>
            {missingComplete.length ? `Mark completed · needs ${missingComplete.join(", ")}` : "✓ Mark completed"}
          </button>
        )}
        {job.status === "completed" && (
          <div className="row">
            <input className="grow" style={{ flex: 1, minWidth: 120 }} aria-label="Invoice number" placeholder="Invoice #"
              value={job.invoice_number ?? ""} onChange={(e) => update((j) => { j.invoice_number = e.target.value; })} />
            <button className="btn primary" onClick={markInvoiced} disabled={!(job.invoice_number ?? "").trim()}>Mark invoiced</button>
            <button className="btn" onClick={() => update((j) => { j.status = "open"; }, { immediate: true })}>Reopen</button>
          </div>
        )}
        {job.status === "invoiced" && (
          <p className="small muted" style={{ margin: 0, textAlign: "center" }}>Invoiced {fmtDate(job.invoiced_at)} · Invoice {job.invoice_number}</p>
        )}
        {!online && <p className="small muted" style={{ margin: 0, textAlign: "center" }}>Offline. Everything is saved on this phone and syncs when you have signal.</p>}
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

type Upd = (fn: (j: Job) => void, opts?: { immediate?: boolean }) => Promise<void>;
type SetData = (fn: (d: JobData) => void) => Promise<void>;

// --------------------------------------------------------- customer & unit

function CustomerUnit({ job, update }: { job: Job; update: Upd }) {
  const app = useApp();
  const d = job.data;
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const shop = app.shop!;

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [] as ({ kind: "c"; c: Customer } | { kind: "v"; v: Vehicle; c?: Customer })[];
    const cs = app.customers.filter((c) => c.name.toLowerCase().includes(t)).slice(0, 4).map((c) => ({ kind: "c" as const, c }));
    const vs = app.vehicles
      .filter((v) => v.unit_number.toLowerCase().includes(t) || v.vin.toLowerCase().includes(t))
      .slice(0, 5)
      .map((v) => ({ kind: "v" as const, v, c: app.customers.find((c) => c.id === v.customer_id) }));
    return [...vs, ...cs];
  }, [q, app.customers, app.vehicles]);

  const pickCustomer = (c: Customer) =>
    update((j) => {
      j.customer_id = c.id;
      j.data.customerName = c.name;
      j.data.pricing.laborRate = Number(c.labor_rate ?? shop.default_labor_rate);
    });
  const pickVehicle = (v: Vehicle, c?: Customer) =>
    update((j) => {
      j.vehicle_id = v.id;
      if (c) {
        j.customer_id = c.id;
        j.data.customerName = c.name;
        j.data.pricing.laborRate = Number(c.labor_rate ?? shop.default_labor_rate);
      }
      Object.assign(j.data.unit, {
        unitNumber: v.unit_number, unitType: v.unit_type, vin: v.vin, year: v.year, make: v.make, model: v.model,
      });
    });

  const setUnit = (k: keyof JobData["unit"], v: string) =>
    update((j) => {
      (j.data.unit as Record<string, string>)[k] = v;
      if (k === "unitNumber" || k === "vin") j.vehicle_id = null; // re-link on next save
    });

  return (
    <section className="card">
      <h2>Customer &amp; unit</h2>
      {!d.customerName && (
        <div className="stack">
          <label className="field">Find a saved customer or unit
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setFocus(true)}
              placeholder="Unit #, VIN, or customer name" autoComplete="off" />
          </label>
          {focus && matches.length > 0 && (
            <div className="suggest">
              {matches.map((m) => m.kind === "v" ? (
                <button key={m.v.id} type="button" onClick={() => { void pickVehicle(m.v, m.c); setQ(""); }}>
                  Unit {m.v.unit_number || "(no #)"} · {[m.v.year, m.v.make, m.v.model].filter(Boolean).join(" ") || m.v.unit_type}
                  <small>{m.c?.name ?? "No customer"}{m.v.vin ? ` · VIN …${m.v.vin.slice(-6)}` : ""}</small>
                </button>
              ) : (
                <button key={m.c.id} type="button" onClick={() => { void pickCustomer(m.c); setQ(""); }}>
                  {m.c.name}<small>Customer</small>
                </button>
              ))}
            </div>
          )}
          {focus && q.trim() && !matches.length && <p className="muted small">No saved match. Type the details below and they&apos;ll be saved for next time.</p>}
        </div>
      )}

      <label className="field">Customer
        <input value={d.customerName} placeholder="Company or owner name" autoComplete="off"
          onChange={(e) => update((j) => { j.data.customerName = e.target.value; j.customer_id = null; })} />
      </label>
      {job.customer_id && d.pricing.laborRate !== Number(shop.default_labor_rate) && (
        <p className="small muted">Customer labor rate: {money(d.pricing.laborRate)}/hr</p>
      )}

      <div className="chips" role="group" aria-label="Unit type">
        {(["truck", "trailer", "reefer", "other"] as UnitType[]).map((t) => (
          <button key={t} type="button" className="chip" aria-pressed={d.unit.unitType === t} onClick={() => setUnit("unitType", t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      <div className="grid2">
        <Field label="Unit #" value={d.unit.unitNumber} onChange={(e) => setUnit("unitNumber", e.target.value)} placeholder="e.g. 412" />
        {d.unit.unitType === "truck"
          ? <Field label="Trailer #" hint="If hooked up" value={d.unit.trailerUnitNumber} onChange={(e) => setUnit("trailerUnitNumber", e.target.value)} />
          : <Field label={mileageLabel(d.unit.unitType)} hint={mileageRequired(d.unit.unitType) ? "Required to complete" : "Optional"} inputMode="numeric"
              value={d.unit.mileage} onChange={(e) => setUnit("mileage", e.target.value)} />}
      </div>

      <VinField value={d.unit.vin} onChange={(v) => setUnit("vin", v)}
        onDecoded={(x) => update((j) => {
          const u = j.data.unit;
          if (!u.year) u.year = x.year;
          if (!u.make) u.make = x.make;
          if (!u.model) u.model = x.model;
        })} />

      <div className="grid3">
        <Field label="Year" inputMode="numeric" maxLength={4} value={d.unit.year} onChange={(e) => setUnit("year", e.target.value.replace(/\D/g, ""))} />
        <Field label="Make" value={d.unit.make} onChange={(e) => setUnit("make", e.target.value)} />
        <Field label="Model" value={d.unit.model} onChange={(e) => setUnit("model", e.target.value)} />
      </div>
      {d.unit.unitType === "truck" && (
        <Field label="Mileage" hint="Required to complete" inputMode="numeric" value={d.unit.mileage}
          onChange={(e) => setUnit("mileage", e.target.value)} placeholder="Odometer" />
      )}

      <details>
        <summary className="small" style={{ cursor: "pointer", fontWeight: 700, minHeight: 32 }}>Driver, location &amp; PO</summary>
        <div className="stack" style={{ marginTop: 10 }}>
          <div className="grid2">
            <Field label="Driver name" value={d.driver.name} onChange={(e) => update((j) => { j.data.driver.name = e.target.value; })} />
            <Field label="Driver phone" type="tel" inputMode="tel" value={d.driver.phone} onChange={(e) => update((j) => { j.data.driver.phone = e.target.value; })} />
          </div>
          <Field label="Location" value={d.location} placeholder="Yard, address, mile marker…" onChange={(e) => update((j) => { j.data.location = e.target.value; })} />
          <Field label="Reference / PO #" value={d.referenceNumber} onChange={(e) => update((j) => { j.data.referenceNumber = e.target.value; })} />
        </div>
      </details>
    </section>
  );
}

// ------------------------------------------------------------- complaints

function Complaints({ job, setData, me }: { job: Job; setData: SetData; me: string }) {
  const d = job.data;
  const laborFor = (cid: string) => d.labor.find((l) => l.kind === "complaint" && l.refId === cid);
  const setHours = (cid: string, hours: number) =>
    setData((x) => {
      const l = x.labor.find((y) => y.kind === "complaint" && y.refId === cid);
      if (l) l.hours = hours;
      else x.labor.push({ id: uid(), kind: "complaint", refId: cid, description: "", hours, tech: me });
    });

  return (
    <section className="card">
      <header><h2>Complaints</h2></header>
      {d.complaints.map((c, i) => (
        <div key={c.id} className="lineitem">
          <header>
            <b>Complaint {i + 1}</b>
            {d.complaints.length > 1 && (
              <button type="button" className="btn sm ghost danger" onClick={() => setData((x) => {
                x.complaints = x.complaints.filter((y) => y.id !== c.id);
                x.labor = x.labor.filter((l) => !(l.kind === "complaint" && l.refId === c.id));
              })}>Remove</button>
            )}
          </header>
          <DictateArea id={`c-${c.id}`} label="What the customer reports" value={c.text} rows={2} placeholder="e.g. Air leak at rear axle"
            onChange={(v) => setData((x) => { x.complaints.find((y) => y.id === c.id)!.text = v; })} />
          <DictateArea id={`ca-${c.id}`} label="Cause: what you found" value={c.cause} rows={2} placeholder="Shorthand is fine, e.g. chafed air line ds"
            onChange={(v) => setData((x) => { x.complaints.find((y) => y.id === c.id)!.cause = v; })} />
          <DictateArea id={`co-${c.id}`} label="Correction: what you did" value={c.correction} rows={2} placeholder="e.g. r&r 3/8 air line, ckd ok"
            onChange={(v) => setData((x) => { x.complaints.find((y) => y.id === c.id)!.correction = v; })} />
          <div className="grid2">
            <NumField label="Labor hours" step="0.25" value={laborFor(c.id)?.hours ?? 0} onChange={(n) => setHours(c.id, n)} />
            <label className="field">Tech
              <input value={laborFor(c.id)?.tech ?? me} onChange={(e) => setData((x) => {
                const l = x.labor.find((y) => y.kind === "complaint" && y.refId === c.id);
                if (l) l.tech = e.target.value;
                else x.labor.push({ id: uid(), kind: "complaint", refId: c.id, description: "", hours: 0, tech: e.target.value });
              })} />
            </label>
          </div>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setData((x) => { x.complaints.push(emptyComplaint()); })}>
        <Icon.plus /> Add complaint
      </button>
    </section>
  );
}

// --------------------------------------------------------------- services

function Services({ job, setData, me }: { job: Job; setData: SetData; me: string }) {
  const app = useApp();
  const presets = app.presets.filter((p) => !p.archived);
  if (!presets.length) return null;
  const d = job.data;
  const has = (pid: string) => d.labor.find((l) => l.kind === "service" && l.refId === pid);
  return (
    <section className="card">
      <h2>Services</h2>
      <div className="chips" role="group" aria-label="Services performed">
        {presets.map((p) => (
          <button key={p.id} type="button" className="chip" aria-pressed={!!has(p.id)} title={p.detail}
            onClick={() => setData((x) => {
              if (has(p.id)) x.labor = x.labor.filter((l) => !(l.kind === "service" && l.refId === p.id));
              else x.labor.push({ id: uid(), kind: "service", refId: p.id, description: p.label, invoiceText: p.invoice_text, hours: Number(p.default_hours), tech: me });
            })}>
            {has(p.id) ? "✓ " : ""}{p.label}
          </button>
        ))}
      </div>
      {d.labor.filter((l) => l.kind === "service").map((l) => (
        <div key={l.id} className="row">
          <span className="grow">{l.description}</span>
          <div style={{ width: 120 }}>
            <NumField label="Hours" step="0.25" value={l.hours} onChange={(n) => setData((x) => { x.labor.find((y) => y.id === l.id)!.hours = n; })} />
          </div>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------- labor & timer

function LaborAndTimer({ job, setData, me }: { job: Job; setData: SetData; me: string }) {
  const d = job.data;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!d.timer.startedAt) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [d.timer.startedAt]);
  const secs = timerSeconds(d.timer);
  const hh = Math.floor(secs / 3600), mm = Math.floor((secs % 3600) / 60), ss = secs % 60;
  const general = d.labor.filter((l) => l.kind === "general");

  return (
    <section className="card">
      <h2>Time &amp; other labor</h2>
      <div className="row">
        <span className="timer" aria-live="off">{String(hh).padStart(2, "0")}:{String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}</span>
        <span className="grow" />
        {d.timer.startedAt
          ? <button type="button" className="btn" onClick={() => setData((x) => { x.timer = { startedAt: null, seconds: timerSeconds(x.timer) }; })}>■ Stop</button>
          : <button type="button" className="btn" onClick={() => setData((x) => { x.timer.startedAt = new Date().toISOString(); })}>▶ Start timer</button>}
        {secs > 0 && !d.timer.startedAt && (
          <button type="button" className="btn sm ghost" onClick={() => setData((x) => { x.timer = { startedAt: null, seconds: 0 }; })}>Reset</button>
        )}
      </div>
      {secs >= 60 && !d.timer.startedAt && (
        <p className="small muted">Timer total: {(Math.round((secs / 3600) * 4) / 4).toFixed(2)} hr (to the nearest ¼ hr). Put it on a complaint or a labor line below.</p>
      )}
      {general.map((l) => (
        <div key={l.id} className="lineitem">
          <label className="field">Description
            <input value={l.description} placeholder="e.g. Travel / service call" onChange={(e) => setData((x) => { x.labor.find((y) => y.id === l.id)!.description = e.target.value; })} />
          </label>
          <div className="grid2">
            <NumField label="Hours" step="0.25" value={l.hours} onChange={(n) => setData((x) => { x.labor.find((y) => y.id === l.id)!.hours = n; })} />
            <label className="field">Tech
              <input value={l.tech} onChange={(e) => setData((x) => { x.labor.find((y) => y.id === l.id)!.tech = e.target.value; })} />
            </label>
          </div>
          <button type="button" className="btn sm ghost danger" onClick={() => setData((x) => { x.labor = x.labor.filter((y) => y.id !== l.id); })}>Remove line</button>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setData((x) => {
        x.labor.push({ id: uid(), kind: "general", refId: null, description: "", hours: secs >= 60 ? Math.round((secs / 3600) * 4) / 4 : 0, tech: me });
      })}><Icon.plus /> Add labor line</button>
    </section>
  );
}

// ------------------------------------------------------------------ parts

function Parts({ job, setData }: { job: Job; setData: SetData }) {
  const d = job.data;
  const markup = d.pricing.partsMarkupPct;
  return (
    <section className="card">
      <header><h2 className="section-title">Parts <span className="count">{d.parts.length || ""}</span></h2></header>
      {d.parts.map((p) => (
        <div key={p.id} className="lineitem">
          <div className="grid2">
            <Field label="Part" value={p.name} placeholder="e.g. Brake chamber 30/30" onChange={(e) => setData((x) => { x.parts.find((y) => y.id === p.id)!.name = e.target.value; })} />
            <Field label="Part #" value={p.partNumber} onChange={(e) => setData((x) => { x.parts.find((y) => y.id === p.id)!.partNumber = e.target.value; })} />
          </div>
          <div className="grid3">
            <NumField label="Qty" step="1" value={p.qty} onChange={(n) => setData((x) => { x.parts.find((y) => y.id === p.id)!.qty = n; })} />
            <NumField label="Cost each $" step="0.01" value={p.costEach} onChange={(n) => setData((x) => { x.parts.find((y) => y.id === p.id)!.costEach = n; })} />
            {d.complaints.length > 1 ? (
              <label className="field">For
                <select value={p.complaintId ?? ""} onChange={(e) => setData((x) => { x.parts.find((y) => y.id === p.id)!.complaintId = e.target.value || null; })}>
                  <option value="">General</option>
                  {d.complaints.map((c, i) => <option key={c.id} value={c.id}>Complaint {i + 1}</option>)}
                </select>
              </label>
            ) : <span />}
          </div>
          <div className="row">
            <span className="small muted grow">Billed {money(p.costEach * (1 + markup / 100) * p.qty)} (cost + {markup}%)</span>
            <button type="button" className="btn sm ghost danger" onClick={() => setData((x) => { x.parts = x.parts.filter((y) => y.id !== p.id); })}>Remove</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setData((x) => {
        x.parts.push({ id: uid(), name: "", partNumber: "", qty: 1, costEach: 0, complaintId: x.complaints.length === 1 ? x.complaints[0].id : null });
      })}><Icon.plus /> Add part</button>
    </section>
  );
}

// -------------------------------------------------------------- checklist

function Checklist({ job, setData }: { job: Job; setData: SetData }) {
  const d = job.data;
  const [newItem, setNewItem] = useState("");
  return (
    <section className="card checklist">
      <header>
        <h2>Inspection checklist</h2>
        {d.checklist.length > 0 && <span className="small muted">{d.checklist.filter((c) => c.status !== "unchecked").length}/{d.checklist.length} checked</span>}
      </header>
      {!d.checklist.length && (
        <button type="button" className="btn" onClick={() => setData((x) => { x.checklist = checklistFor(x.unit.unitType); })}>
          Add {d.unit.unitType} inspection checklist
        </button>
      )}
      {d.checklist.map((c) => (
        <div key={c.id} className="item">
          <div>
            <div>{c.label}</div>
            {c.status === "fail" && (
              <input style={{ marginTop: 6 }} placeholder="What needs attention?" value={c.note}
                onChange={(e) => setData((x) => { x.checklist.find((y) => y.id === c.id)!.note = e.target.value; })} />
            )}
          </div>
          <div className="seg" role="group" aria-label={c.label}>
            {(["pass", "fail", "na"] as const).map((s) => (
              <button key={s} type="button" className={s} aria-pressed={c.status === s}
                onClick={() => setData((x) => { const it = x.checklist.find((y) => y.id === c.id)!; it.status = it.status === s ? "unchecked" : s; })}>
                {s === "pass" ? "OK" : s === "fail" ? "Fix" : "N/A"}
              </button>
            ))}
          </div>
        </div>
      ))}
      {d.checklist.length > 0 && (
        <div className="row">
          <input className="grow" style={{ flex: 1 }} placeholder="Add an item" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="New checklist item" />
          <button type="button" className="btn" disabled={!newItem.trim()} onClick={() => {
            void setData((x) => { x.checklist.push({ id: uid(), label: newItem.trim(), status: "unchecked", note: "" }); });
            setNewItem("");
          }}>Add</button>
        </div>
      )}
    </section>
  );
}

// -------------------------------------------------------------- signature

function Signature({ job, setData }: { job: Job; setData: SetData }) {
  const d = job.data;
  const url = useFileUrl(d.signature.path);
  const [name, setName] = useState(d.signature.signerName);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card">
      <h2>Customer signature</h2>
      <label className="check">
        <input type="checkbox" checked={d.signature.required} onChange={(e) => setData((x) => { x.signature.required = e.target.checked; })} />
        Signature required before completing
      </label>
      {d.signature.path ? (
        <div className="stack">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {url && <img src={url} alt="Customer signature" style={{ background: "#fff", borderRadius: 10, maxHeight: 140, objectFit: "contain", border: "1px solid var(--line)" }} />}
          <p className="small muted">Signed by {d.signature.signerName} · {fmtDate(d.signature.signedAt, true)}</p>
          <button type="button" className="btn sm" onClick={() => setData((x) => { x.signature = { ...x.signature, path: "", signerName: "", signedAt: "" }; })}>Clear signature</button>
        </div>
      ) : d.signature.required || name ? (
        <>
          <Field label="Signer's printed name" value={name} onChange={(e) => setName(e.target.value)} />
          {err && <div className="banner bad">{err}</div>}
          <SignaturePad onSave={async (png) => {
            if (!name.trim()) return setErr("Enter the signer's name first.");
            const path = await queueFile({ shopId: job.shop_id, jobId: job.id, blob: png, name: "sig.png", kind: "signature" });
            await setData((x) => { x.signature = { ...x.signature, path, signerName: name.trim(), signedAt: new Date().toISOString() }; });
          }} />
        </>
      ) : (
        <button type="button" className="btn" onClick={() => setName(" ")}>Collect a signature anyway</button>
      )}
    </section>
  );
}

// ----------------------------------------------------------------- totals

function Totals({ job }: { job: Job }) {
  const t = computeTotals(job.data);
  const p = job.data.pricing;
  return (
    <section className="card">
      <h2>Totals</h2>
      <div className="totals">
        <div className="r"><span>Labor · {t.laborHours.toFixed(2)} hr @ {money(p.laborRate)}</span><span>{money(t.labor)}</span></div>
        <div className="r"><span>Parts (cost {money(t.partsCost)} + {p.partsMarkupPct}%)</span><span>{money(t.parts)}</span></div>
        {t.supplies > 0 && <div className="r"><span>Shop supplies ({p.suppliesPct}% of labor{p.suppliesCap != null ? `, max ${money(p.suppliesCap)}` : ""})</span><span>{money(t.supplies)}</span></div>}
        {t.tax > 0 && <div className="r"><span>Tax ({p.taxRatePct}%)</span><span>{money(t.tax)}</span></div>}
        <div className="r total"><span>Total</span><span>{money(t.total)}</span></div>
      </div>
    </section>
  );
}

// -------------------------------------------------------------- paperwork

function Paperwork({ job }: { job: Job }) {
  const app = useApp();
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const compile = () => {
    setText(compileInvoiceText(job.data));
    setCopied(false);
  };
  const copy = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };

  const pdf = async () => {
    setBusy(true);
    setErr(null);
    try {
      let sig: ArrayBuffer | null = null;
      if (job.data.signature.path) {
        const local = await pendingBlob(job.data.signature.path).catch(() => null);
        if (local) sig = await local.arrayBuffer();
        else {
          const u = await signedUrl(job.data.signature.path);
          if (u) sig = await (await fetch(u)).arrayBuffer();
        }
      }
      const techs = [...new Set(job.data.labor.map((l) => l.tech).filter(Boolean))];
      const { buildReport, reportFileName } = await import("@/lib/report"); // pdf-lib only loads when needed
      const bytes = await buildReport(job, app.shop!, { signaturePng: sig, techNames: techs });
      const file = new File([bytes as BlobPart], reportFileName(job), { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: file.name }).catch(() => {});
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Paperwork</h2>
      <div className="row">
        <button type="button" className="btn" onClick={compile}><Icon.copy /> Invoice description</button>
        <button type="button" className="btn" onClick={pdf} disabled={busy}><Icon.share /> {busy ? "Building…" : "Customer report (PDF)"}</button>
      </div>
      {err && <div className="banner bad">{err}</div>}
      {text !== null && (
        <div className="stack">
          <p className="small muted">Shorthand expanded (e.g. &quot;r&amp;r&quot; → &quot;removed and replaced&quot;). Edit if needed, then copy into your invoice.</p>
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} aria-label="Invoice description" />
          <button type="button" className="btn primary" onClick={copy}>{copied ? "✓ Copied" : "Copy to clipboard"}</button>
        </div>
      )}
    </section>
  );
}

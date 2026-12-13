"use client";
import { useState } from "react";
import { Shell } from "@/components/Shell";
import { PRODUCT_NAME, useApp } from "@/components/AppProvider";
import { Field, NumField } from "@/components/fields";
import { Icon, ThemePicker, Toast } from "@/components/ui";
import { sb } from "@/lib/supabase";
import { computeTotals, money } from "@/lib/pricing";
import type { ServicePreset, Shop } from "@/lib/types";

export default function SettingsPage() {
  return (
    <Shell title="Settings">
      <Inner />
    </Shell>
  );
}

function Inner() {
  const app = useApp();
  return (
    <>
      {app.isAdmin && <ShopSettings />}
      {app.isAdmin && <Presets />}
      <section className="card">
        <h2>Account</h2>
        <p className="muted small">Signed in as {app.session?.user.email} · {app.role} at {app.shop?.name}</p>
        {app.memberships.length > 1 && (
          <label className="field">Shop
            <select value={app.shop?.id} onChange={(e) => app.switchShop(e.target.value)}>
              {app.memberships.map((m) => <option key={m.shop_id} value={m.shop_id}>{m.shops.name}</option>)}
            </select>
          </label>
        )}
        <div className="row"><span className="grow">Theme</span><ThemePicker /></div>
        <button className="btn" onClick={() => sb().auth.signOut()}>Sign out</button>
        <p className="muted small">{PRODUCT_NAME}. Jobs save on this device first and sync when you have signal, so it works in yards with no coverage.</p>
      </section>
    </>
  );
}

function ShopSettings() {
  const app = useApp();
  const [s, setS] = useState<Shop>(app.shop!);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(s) !== JSON.stringify(app.shop);

  const save = async () => {
    setBusy(true);
    setErr(null);
    const { id, ...rest } = s;
    const { next_job_number: _n, created_at: _c, ...row } = rest as Shop & { next_job_number?: number; created_at?: string };
    void _n; void _c;
    const { data, error } = await sb().from("shops").update(row).eq("id", id).select().single();
    setBusy(false);
    if (error) return setErr(error.message);
    app.setShop(data as Shop);
    void app.reloadMemberships();
    setMsg("Settings saved. New jobs use these prices; existing jobs keep the prices they started with.");
  };

  // Worked example so the owner can see what the numbers mean.
  const example = computeTotals({
    pricing: {
      laborRate: s.default_labor_rate, partsMarkupPct: s.parts_markup_pct, suppliesPct: s.shop_supplies_pct,
      suppliesCap: s.shop_supplies_cap, taxRatePct: s.tax_rate_pct, taxParts: s.tax_parts, taxLabor: s.tax_labor,
    },
    labor: [{ id: "x", refId: null, kind: "general", description: "", hours: 2, tech: "" }],
    parts: [{ id: "p", name: "Part", partNumber: "", qty: 1, costEach: 100, complaintId: null }],
  });

  return (
    <>
      <section className="card">
        <h2>Shop</h2>
        <Field label="Shop name" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
        <div className="grid2">
          <Field label="Phone" type="tel" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} />
          <Field label="Email" type="email" value={s.email} onChange={(e) => setS({ ...s, email: e.target.value })} />
        </div>
        <Field label="Address" hint="Printed on customer reports" value={s.address} onChange={(e) => setS({ ...s, address: e.target.value })} />
      </section>

      <section className="card">
        <h2>Pricing</h2>
        <div className="grid2">
          <NumField label="Default labor rate $/hr" step="0.01" value={s.default_labor_rate} onChange={(n) => setS({ ...s, default_labor_rate: n })} />
          <NumField label="Parts markup %" step="0.5" value={s.parts_markup_pct} onChange={(n) => setS({ ...s, parts_markup_pct: n })} />
          <NumField label="Shop supplies % of labor" step="0.5" value={s.shop_supplies_pct} onChange={(n) => setS({ ...s, shop_supplies_pct: n })} />
          <label className="field">Shop supplies cap $
            <input type="number" inputMode="decimal" min={0} step="0.01" placeholder="No cap" value={s.shop_supplies_cap ?? ""}
              onChange={(e) => setS({ ...s, shop_supplies_cap: e.target.value === "" ? null : Number(e.target.value) })} />
          </label>
          <NumField label="Sales tax %" step="0.001" value={s.tax_rate_pct} onChange={(n) => setS({ ...s, tax_rate_pct: n })} />
          <div className="stack">
            <label className="check"><input type="checkbox" checked={s.tax_parts} onChange={(e) => setS({ ...s, tax_parts: e.target.checked })} /> Tax parts</label>
            <label className="check"><input type="checkbox" checked={s.tax_labor} onChange={(e) => setS({ ...s, tax_labor: e.target.checked })} /> Tax labor &amp; supplies</label>
          </div>
        </div>
        <div className="banner info small">
          <span>Example: 2 hr labor + a $100 part = {money(example.labor)} labor + {money(example.parts)} parts
            {example.supplies ? ` + ${money(example.supplies)} supplies` : ""}{example.tax ? ` + ${money(example.tax)} tax` : ""} = <b>{money(example.total)}</b></span>
        </div>
        <p className="muted small">Tax rules vary by state and by whether you&apos;re mobile. Check with your accountant. If your invoicing software adds tax, leave tax at 0 here.</p>
      </section>

      <section className="card">
        <h2>Workflow</h2>
        <label className="check"><input type="checkbox" checked={s.signature_default} onChange={(e) => setS({ ...s, signature_default: e.target.checked })} /> New jobs require a customer signature</label>
        <NumField label="Move invoiced jobs to Filed after (days)" step="1" min={1} value={s.auto_file_days} onChange={(n) => setS({ ...s, auto_file_days: Math.max(1, Math.round(n)) })} />
      </section>

      {err && <div className="banner bad">{err}</div>}
      <button className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save settings"}</button>
      <Toast msg={msg} onDone={() => setMsg(null)} ms={6000} />
    </>
  );
}

function Presets() {
  const app = useApp();
  const [edit, setEdit] = useState<Partial<ServicePreset> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = app.presets;

  const save = async () => {
    if (!edit) return;
    const row = { label: edit.label?.trim(), detail: edit.detail ?? "", default_hours: Number(edit.default_hours ?? 0), invoice_text: edit.invoice_text ?? "", archived: !!edit.archived };
    const r = edit.id
      ? await sb().from("service_presets").update(row).eq("id", edit.id)
      : await sb().from("service_presets").insert({ ...row, shop_id: app.shop!.id, sort: list.length + 1 });
    if (r.error) return setErr(r.error.message);
    setEdit(null);
    void app.reloadShopData();
  };

  return (
    <section className="card">
      <header><h2>Service presets</h2><button className="btn sm" onClick={() => setEdit({ label: "", default_hours: 0.5 })}><Icon.plus /> Add</button></header>
      <p className="muted small">One-tap services on every job, with default hours and the text that goes on the invoice.</p>
      {list.map((p) => (
        <div key={p.id} className="row" style={{ opacity: p.archived ? 0.5 : 1 }}>
          <div className="grow"><b>{p.label}</b> <span className="muted small">{Number(p.default_hours)} hr{p.archived ? " · hidden" : ""}</span><div className="small muted">{p.detail}</div></div>
          <button className="btn sm" onClick={() => setEdit(p)}>Edit</button>
        </div>
      ))}
      {edit && (
        <div className="lineitem">
          <Field label="Name" value={edit.label ?? ""} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
          <Field label="Short description" value={edit.detail ?? ""} onChange={(e) => setEdit({ ...edit, detail: e.target.value })} />
          <NumField label="Default hours" step="0.25" value={Number(edit.default_hours ?? 0)} onChange={(n) => setEdit({ ...edit, default_hours: n })} />
          <label className="field">Invoice text<textarea rows={4} value={edit.invoice_text ?? ""} onChange={(e) => setEdit({ ...edit, invoice_text: e.target.value })} /></label>
          {edit.id && <label className="check"><input type="checkbox" checked={!!edit.archived} onChange={(e) => setEdit({ ...edit, archived: e.target.checked })} /> Hide from new jobs</label>}
          {err && <div className="banner bad">{err}</div>}
          <div className="row"><button className="btn primary" disabled={!edit.label?.trim()} onClick={save}>Save preset</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
    </section>
  );
}

"use client";
import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { useApp } from "@/components/AppProvider";
import { Field } from "@/components/fields";
import { Icon, Modal, fmtDate } from "@/components/ui";
import { sb } from "@/lib/supabase";
import type { Role } from "@/lib/types";

interface Member { user_id: string; role: Role; display_name: string; active: boolean; email: string; last_sign_in_at: string | null }

async function api(method: string, body?: unknown, shop?: string) {
  const { data } = await sb().auth.getSession();
  const r = await fetch(`/api/team${method === "GET" ? `?shop=${shop}` : ""}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j as { members: Member[]; existed?: boolean };
}

export default function TeamPage() {
  return (
    <Shell title="Team">
      <Inner />
    </Shell>
  );
}

function Inner() {
  const app = useApp();
  const shop = app.shop!.id;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<Member | null>(null);

  const load = useCallback(() => api("GET", undefined, shop).then((r) => setMembers(r.members)).catch((e) => setErr(e.message)), [shop]);
  useEffect(() => { void load(); }, [load]);

  if (!app.isAdmin) return <p>Only admins can manage the team.</p>;

  const patch = async (m: Member, change: Partial<Member> & { password?: string }) => {
    setErr(null);
    try {
      const r = await api("PATCH", { shop, user_id: m.user_id, ...change });
      setMembers(r.members);
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
  };

  return (
    <>
      <section className="card">
        <header><h2>People</h2><button className="btn primary sm" onClick={() => setAdding(true)}><Icon.plus /> Add person</button></header>
        <p className="muted small">Techs can write and complete jobs. Admins can also set prices and labor rates, delete jobs, reopen invoiced jobs, and manage the team.</p>
        {err && <div className="banner bad">{err}</div>}
        {!members && !err && <p className="muted">Loading…</p>}
        {members?.map((m) => (
          <div key={m.user_id} className="lineitem" style={{ opacity: m.active ? 1 : 0.6 }}>
            <div className="row">
              <div className="grow">
                <b>{m.display_name}</b>{m.user_id === app.session?.user.id && <span className="muted"> (you)</span>}
                <div className="small muted">{m.email}{m.last_sign_in_at ? ` · last seen ${fmtDate(m.last_sign_in_at)}` : " · never signed in"}</div>
              </div>
              {!m.active && <span className="pill bad">Disabled</span>}
            </div>
            <div className="row">
              <select aria-label={`Role for ${m.display_name}`} value={m.role} style={{ width: "auto" }}
                disabled={m.user_id === app.session?.user.id || (m.role === "owner" && app.role !== "owner")}
                onChange={(e) => void patch(m, { role: e.target.value as Role })}>
                <option value="tech">Tech</option>
                <option value="admin" disabled={app.role !== "owner"}>Admin</option>
                <option value="owner" disabled={app.role !== "owner"}>Owner</option>
              </select>
              {m.user_id !== app.session?.user.id && (
                <button className={`btn sm ${m.active ? "danger" : ""}`} onClick={() => void patch(m, { active: !m.active })}>
                  {m.active ? "Disable login" : "Re-enable"}
                </button>
              )}
              {m.role === "tech" && <button className="btn sm" onClick={() => setResetFor(m)}>Set password</button>}
            </div>
          </div>
        ))}
        <p className="muted small">Disabling someone blocks their access right away. Jobs they wrote stay on file.</p>
      </section>
      {adding && <AddPerson shop={shop} onClose={() => setAdding(false)} onDone={(ms) => { setMembers(ms); setAdding(false); }} canAddAdmin={app.role === "owner"} />}
      {resetFor && (
        <ResetPassword m={resetFor} onClose={() => setResetFor(null)} onSave={async (pw) => { if (await patch(resetFor, { password: pw })) setResetFor(null); }} />
      )}
    </>
  );
}

function AddPerson({ shop, onClose, onDone, canAddAdmin }: { shop: string; onClose: () => void; onDone: (m: Member[]) => void; canAddAdmin: boolean }) {
  const [f, setF] = useState({ name: "", email: "", password: "", role: "tech" as Role });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api("POST", { shop, ...f });
      onDone(r.members);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Add a person" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Mike" autoFocus />
        <Field label="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Field label="Temporary password" hint="8+ characters. Give it to them; they sign in with it. Not needed if they already have an account." type="text"
          value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="off" />
        <label className="field">Role
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="tech">Tech</option>
            {canAddAdmin && <option value="admin">Admin</option>}
          </select>
        </label>
        {err && <div className="banner bad">{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add to shop"}</button>
      </form>
    </Modal>
  );
}

function ResetPassword({ m, onClose, onSave }: { m: Member; onClose: () => void; onSave: (pw: string) => void }) {
  const [pw, setPw] = useState("");
  return (
    <Modal title={`New password for ${m.display_name}`} onClose={onClose}>
      <Field label="Temporary password" hint="8+ characters" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" />
      <button className="btn primary" disabled={pw.length < 8} onClick={() => onSave(pw)}>Set password</button>
    </Modal>
  );
}

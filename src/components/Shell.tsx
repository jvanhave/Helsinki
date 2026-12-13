"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PRODUCT_NAME, useApp } from "./AppProvider";
import { Icon, SyncBadge, useOnline } from "./ui";
import { sb, supabaseConfigured } from "@/lib/supabase";

/** Wraps every signed-in page: gates auth/onboarding, renders top bar and navigation. */
export function Shell({ title, back, actions, children }: {
  title?: React.ReactNode; back?: string; actions?: React.ReactNode; children: React.ReactNode;
}) {
  const app = useApp();
  const router = useRouter();
  const path = usePathname();
  const online = useOnline();

  useEffect(() => {
    if (supabaseConfigured() && app.ready && !app.session) router.replace("/login");
  }, [app.ready, app.session, router]);

  // Offline, turn in-app link clicks into full page loads served by the service worker.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (navigator.onLine || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
      const a = (e.target as HTMLElement).closest("a");
      if (!a || a.target || a.origin !== location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      location.assign(a.href);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!supabaseConfigured()) return <SetupNeeded />;
  if (!app.ready || !app.session) return <div className="auth"><p className="muted">Loading…</p></div>;
  if (app.accessDisabled) return <AccessDisabled />;
  if (!app.memberships.length) return <Onboarding />;
  if (!app.shop) return <div className="auth"><p className="muted">Loading shop…</p></div>;

  const nav = [
    { href: "/", label: "Jobs", icon: <Icon.jobs /> },
    { href: "/customers", label: "Customers", icon: <Icon.truck /> },
    ...(app.isAdmin ? [{ href: "/team", label: "Team", icon: <Icon.people /> }] : []),
    { href: "/settings", label: app.isAdmin ? "Settings" : "Account", icon: <Icon.gear /> },
  ];

  return (
    <div className="app">
      <div className="topbar">
        {back && (
          <Link className="btn icon ghost" href={back} prefetch={online ? undefined : false} aria-label="Back">
            <Icon.back />
          </Link>
        )}
        <div className="title">
          <b>{title ?? app.shop.name}</b>
          {title && <small>{app.shop.name}</small>}
        </div>
        <SyncBadge />
        {actions}
      </div>
      <main className="page">{children}</main>
      <nav className="bottomnav" aria-label="Main">
        {nav.map((n) => {
          const current = n.href === "/" ? path === "/" || path.startsWith("/job") : path.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href} prefetch={online ? undefined : false} aria-current={current ? "page" : undefined}>
              {n.icon}
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function SetupNeeded() {
  return (
    <div className="auth">
      <div className="card">
        <h1>Setup needed</h1>
        <p>
          Set <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> (and the server-only{" "}
          <code>SUPABASE_SERVICE_ROLE_KEY</code>), then redeploy. See README.md.
        </p>
      </div>
    </div>
  );
}

function AccessDisabled() {
  return (
    <div className="auth">
      <div className="card">
        <h1>Access disabled</h1>
        <p>An admin at your shop has turned off your login. Your job records are unchanged. Ask them to re-enable you.</p>
        <button className="btn" onClick={() => sb().auth.signOut()}>Sign out</button>
      </div>
    </div>
  );
}

function Onboarding() {
  const app = useApp();
  const [name, setName] = useState("");
  const [display, setDisplay] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await sb().rpc("create_shop", { p_name: name, p_display_name: display });
    setBusy(false);
    if (error) return setErr(error.message);
    await app.reloadMemberships();
  };

  return (
    <div className="auth">
      <form className="card" onSubmit={create}>
        <div className="brand"><span className="logo">S</span><h1>Set up your shop</h1></div>
        <p className="muted">
          You&apos;re signed in as {app.session?.user.email}. Create your shop to start writing job sheets. If your
          boss already uses {PRODUCT_NAME}, ask them to add you from their Team page instead.
        </p>
        <label className="field">Shop name
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Northside Mobile Diesel" autoFocus />
        </label>
        <label className="field">Your name <span className="hint">Shown on jobs you start</span>
          <input required value={display} onChange={(e) => setDisplay(e.target.value)} placeholder="e.g. Frank" />
        </label>
        {err && <div className="banner bad">{err}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? "Creating…" : "Create shop"}</button>
        <button type="button" className="btn ghost" onClick={() => sb().auth.signOut()}>Sign out</button>
      </form>
    </div>
  );
}

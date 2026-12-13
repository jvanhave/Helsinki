"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { jobStore } from "@/lib/store";

const P = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export const Icon = {
  jobs: () => <svg viewBox="0 0 24 24" {...P}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></svg>,
  people: () => <svg viewBox="0 0 24 24" {...P}><path d="M3 18v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1" /><circle cx="9" cy="7" r="3.5" /><path d="M16 4a3.5 3.5 0 0 1 0 7M21 18v-1a4 4 0 0 0-3-3.9" /></svg>,
  truck: () => <svg viewBox="0 0 24 24" {...P}><path d="M2 6h11v10H2zM13 10h4l4 4v2h-8z" /><circle cx="6" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></svg>,
  gear: () => <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>,
  plus: () => <svg viewBox="0 0 24 24" {...P}><path d="M12 5v14M5 12h14" /></svg>,
  back: () => <svg viewBox="0 0 24 24" {...P}><path d="M15 18l-6-6 6-6" /></svg>,
  mic: () => <svg viewBox="0 0 24 24" {...P}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  camera: () => <svg viewBox="0 0 24 24" {...P}><path d="M4 7h3l2-3h6l2 3h3v13H4z" /><circle cx="12" cy="13" r="4" /></svg>,
  scan: () => <svg viewBox="0 0 24 24" {...P}><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" /></svg>,
  x: () => <svg viewBox="0 0 24 24" {...P}><path d="M6 6l12 12M18 6L6 18" /></svg>,
  search: () => <svg viewBox="0 0 24 24" {...P}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>,
  share: () => <svg viewBox="0 0 24 24" {...P}><path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" /></svg>,
  copy: () => <svg viewBox="0 0 24 24" {...P}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>,
  team: () => <svg viewBox="0 0 24 24" {...P}><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg>,
};

export function useOnline() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(navigator.onLine);
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener("online", a);
    window.addEventListener("offline", b);
    return () => {
      window.removeEventListener("online", a);
      window.removeEventListener("offline", b);
    };
  }, []);
  return on;
}

export function useJobs() {
  return useSyncExternalStore(jobStore.subscribe, jobStore.getSnapshot, jobStore.getSnapshot);
}

export function SyncBadge() {
  const { state, pending } = useJobs();
  const online = useOnline();
  const s = !online ? "offline" : state;
  const label =
    s === "offline" ? (pending ? `Offline · ${pending} to sync` : "Offline")
    : s === "syncing" ? "Syncing…"
    : s === "error" ? "Sync problem"
    : pending ? `${pending} to sync` : "Saved";
  return (
    <span className={`sync ${s}`} role="status" aria-live="polite" title="Changes save on this device first, then sync">
      <span className="dot" aria-hidden /> {label}
    </span>
  );
}

export function Toast({ msg, action, onAction, onDone, ms = 5000 }: {
  msg: string | null; action?: string; onAction?: () => void; onDone: () => void; ms?: number;
}) {
  // Keep the latest callback in a ref so parent re-renders don't restart the countdown.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => done.current(), ms);
    return () => clearTimeout(t);
  }, [msg, ms]);
  if (!msg) return null;
  return (
    <div className="toast" role="status" aria-live="polite">
      <span>{msg}</span>
      {action && <button onClick={() => { onAction?.(); onDone(); }}>{action}</button>}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="row">
          <h2 className="grow">{title}</h2>
          <button className="btn icon ghost" onClick={onClose} aria-label="Close"><Icon.x /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function ThemePicker() {
  const [pref, setPref] = useState("auto");
  useEffect(() => setPref(localStorage.getItem("shopsheet:theme") ?? "auto"), []);
  const set = (p: string) => {
    setPref(p);
    localStorage.setItem("shopsheet:theme", p);
    const dark = p === "dark" || (p === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  };
  return (
    <div className="seg" role="group" aria-label="Theme">
      {["auto", "light", "dark"].map((p) => (
        <button key={p} className="opt" aria-pressed={pref === p} onClick={() => set(p)}>
          {p[0].toUpperCase() + p.slice(1)}
        </button>
      ))}
    </div>
  );
}

export const fmtDate = (iso: string | null | undefined, withTime = false) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) });
};

/**
 * Navigate inside the app. Online: normal client-side navigation. Offline: a full page
 * load, which the service worker answers from its cache. (Next.js client navigation
 * needs a server round-trip for route data and silently stalls with no signal.)
 */
export function go(router: { push: (u: string) => void }, url: string) {
  if (typeof navigator !== "undefined" && !navigator.onLine) window.location.assign(url);
  else router.push(url);
}

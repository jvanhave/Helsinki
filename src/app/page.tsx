"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { Shell } from "@/components/Shell";
import { useApp } from "@/components/AppProvider";
import { Icon, Toast, fmtDate, go, useJobs, useOnline } from "@/components/ui";
import { jobStore } from "@/lib/store";
import { jobTitle, newJobData, searchText, uid } from "@/lib/job";
import { snapshotPricing } from "@/lib/pricing";
import { boardTab, gateErrors, type BoardTab } from "@/lib/workflow";
import type { Job } from "@/lib/types";

const TABS: { key: BoardTab; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "completed", label: "Ready to invoice" },
  { key: "invoiced", label: "Invoiced" },
  { key: "filed", label: "Filed" },
];

export default function Board() {
  return (
    <Shell>
      <Suspense>
        <BoardInner />
      </Suspense>
    </Shell>
  );
}

function BoardInner() {
  const app = useApp();
  const router = useRouter();
  const { jobs, loaded } = useJobs();
  const [tab, setTab] = useState<BoardTab>("open");
  const [q, setQ] = useState("");
  const shop = app.shop!;
  const params = useSearchParams();
  const [deletedId, setDeletedId] = useState<string | null>(params.get("deleted"));
  const undoDelete = () => {
    const e = deletedId ? jobStore.entry(deletedId) : null;
    if (e) void jobStore.save({ ...e.local, deleted_at: null }, { immediate: true });
  };

  const byTab = useMemo(() => {
    const m: Record<BoardTab, Job[]> = { open: [], completed: [], invoiced: [], filed: [] };
    for (const j of jobs) m[boardTab(j, shop.auto_file_days)].push(j);
    return m;
  }, [jobs, shop.auto_file_days]);

  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Searching looks across every tab, so "where's that job for unit 412?" just works.
  const list = terms.length ? jobs.filter((j) => terms.every((t) => searchText(j).includes(t))) : byTab[tab];

  const start = () => {
    const id = uid();
    const job: Job = {
      id, shop_id: shop.id, number: null, status: "open", customer_id: null, vehicle_id: null,
      data: newJobData({ pricing: snapshotPricing(shop, null), signatureRequired: shop.signature_default }),
      version: 0, invoice_number: null, created_by: app.session!.user.id,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      completed_at: null, invoiced_at: null, deleted_at: null,
    };
    job.data.labor = [];
    void jobStore.save(job);
    go(router, `/job?id=${id}&new=1`);
  };

  return (
    <>
      <div className="input-wrap">
        <label className="sr-only" htmlFor="search">Search jobs</label>
        <input id="search" type="search" placeholder="Search customer, unit #, VIN, invoice #, driver…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!terms.length && (
        <div className="tabs" role="group" aria-label="Job status">
          {TABS.map((t) => (
            <button key={t.key} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label}<span className="n">{byTab[t.key].length}</span>
            </button>
          ))}
        </div>
      )}
      {terms.length > 0 && <p className="muted small">{list.length} match{list.length === 1 ? "" : "es"} across all tabs</p>}

      <div className="stack">
        {list.map((j) => <JobCard key={j.id} job={j} autoFileDays={shop.auto_file_days} />)}
        {!list.length && (
          <div className="empty">
            {!loaded && !jobs.length ? <p>Loading jobs…</p>
              : terms.length ? <><b>No matches</b>Try a unit number, part of a VIN, or a customer name.</>
              : tab === "open" ? <><b>No open jobs</b>Tap <em>New job</em> when you get to the truck.</>
              : <><b>Nothing here yet</b></>}
          </div>
        )}
      </div>

      <button className="btn primary fab" onClick={start}><Icon.plus /> New job</button>
      <Toast msg={deletedId ? "Job deleted" : null} action="Undo" onAction={undoDelete} ms={8000}
        onDone={() => { setDeletedId(null); router.replace("/"); }} />
    </>
  );
}

function JobCard({ job, autoFileDays }: { job: Job; autoFileDays: number }) {
  const t = boardTab(job, autoFileDays);
  const e = jobStore.entry(job.id);
  const d = job.data;
  const online = useOnline();
  const missing = job.status === "open" ? gateErrors(job, "completed") : [];
  const firstComplaint = d.complaints.find((c) => c.text.trim())?.text;
  const unitLine = [d.unit.year, d.unit.make, d.unit.model].filter(Boolean).join(" ");
  return (
    <Link className="jobcard" href={`/job?id=${job.id}`} prefetch={online ? undefined : false}>
      <div className="top">
        <b>{jobTitle(job)}</b>
        <span className={`pill ${t}`}>{t === "completed" ? "Ready" : t[0].toUpperCase() + t.slice(1)}</span>
      </div>
      {firstComplaint && <div className="complaint">{firstComplaint}</div>}
      <div className="meta">
        <span>{job.number ? `Job ${job.number}` : "New · not synced"}</span>
        {unitLine && <span>{unitLine}</span>}
        {job.invoice_number && <span>Inv {job.invoice_number}</span>}
        <span>{fmtDate(job.updated_at)}</span>
      </div>
      {(e?.error || e?.conflicts?.length || (missing.length > 0 && missing.length < 3) || d.timer.startedAt) && (
        <div className="row">
          {e?.error && <span className="pill bad">Not saved: {e.error.slice(0, 60)}</span>}
          {!!e?.conflicts?.length && <span className="pill warn">Edited on 2 devices</span>}
          {d.timer.startedAt && <span className="pill warn">⏱ Timer running</span>}
          {missing.length > 0 && missing.length < 3 && <span className="pill warn">Needs {missing.join(", ")}</span>}
        </div>
      )}
    </Link>
  );
}

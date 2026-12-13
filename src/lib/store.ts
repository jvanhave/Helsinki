"use client";
// Offline-first job store.
//
// Every job lives in localStorage as { local, base, dirty }:
//   local = what this device shows and edits
//   base  = the last copy confirmed by the server (null = never synced)
// Saving only touches `local` and marks it dirty; sync() pushes dirty jobs using the
// job's `version` as an optimistic lock. If someone else saved first, the update matches
// zero rows; we fetch their copy and run a three-way merge (base, local, server) so no
// one's work is silently overwritten.

import { merge3 } from "./merge";
import { normalizeJob } from "./job";
import { isNetworkError, sb } from "./supabase";
import type { Job } from "./types";

export type SyncState = "idle" | "syncing" | "offline" | "error";

interface Entry {
  local: Job;
  base: Job | null;
  dirty: boolean;
  error?: string;
  conflicts?: string[];
}

const MERGE_FIELDS = ["status", "invoice_number", "customer_id", "vehicle_id", "data", "deleted_at"] as const;
type MergeShape = Pick<Job, (typeof MERGE_FIELDS)[number]>;
const pick = (j: Job): MergeShape =>
  Object.fromEntries(MERGE_FIELDS.map((k) => [k, j[k]])) as MergeShape;

class JobStore {
  private shopId: string | null = null;
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private snapshot: { jobs: Job[]; state: SyncState; pending: number; loaded: boolean } = {
    jobs: [], state: "idle", pending: 0, loaded: false,
  };
  private state: SyncState = "idle";
  private loaded = false;
  private syncing: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private channel: ReturnType<ReturnType<typeof sb>["channel"]> | null = null;

  private key() {
    return `shopsheet:jobs:${this.shopId}`;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snapshot;

  private emit() {
    const jobs = [...this.entries.values()]
      .map((e) => e.local)
      .filter((j) => !j.deleted_at)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const pending = [...this.entries.values()].filter((e) => e.dirty).length;
    this.snapshot = { jobs, state: this.state, pending, loaded: this.loaded };
    this.listeners.forEach((l) => l());
  }

  private persist() {
    if (!this.shopId) return;
    try {
      localStorage.setItem(this.key(), JSON.stringify([...this.entries.values()]));
    } catch {
      /* storage full: data still in memory; sync will still push it */
    }
  }

  entry(id: string) {
    return this.entries.get(id);
  }

  /** Switch shop: load the device cache immediately, then refresh from the server. */
  async open(shopId: string) {
    if (this.shopId === shopId) return;
    this.channel?.unsubscribe();
    this.shopId = shopId;
    this.entries.clear();
    this.loaded = false;
    try {
      const raw = JSON.parse(localStorage.getItem(this.key()) ?? "[]") as Entry[];
      raw.forEach((e) => this.entries.set(e.local.id, { ...e, local: normalizeJob(e.local) }));
    } catch {
      /* corrupt cache: start empty, server copy wins */
    }
    this.emit();
    this.channel = sb()
      .channel(`jobs-${shopId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "jobs", filter: `shop_id=eq.${shopId}` }, (p) => {
        const row = p.new as Job | undefined;
        if (row?.id) this.acceptServer(row);
      })
      .subscribe();
    await this.refresh();
    void this.sync();
  }

  close() {
    this.channel?.unsubscribe();
    this.channel = null;
    this.shopId = null;
    this.entries.clear();
    this.emit();
  }

  /** Server copy arrived: replace clean entries; dirty ones keep local edits until sync merges. */
  private acceptServer(row: Job) {
    const j = normalizeJob(row);
    const e = this.entries.get(j.id);
    if (!e) this.entries.set(j.id, { local: j, base: j, dirty: false });
    else if (!e.dirty) this.entries.set(j.id, { local: j, base: j, dirty: false });
    else if (!e.base || j.version > e.base.version) {
      // keep local edits; sync() will merge against this newer server copy
    }
    this.persist();
    this.emit();
  }

  async refresh() {
    if (!this.shopId) return;
    if (!navigator.onLine) {
      this.state = "offline";
      this.emit();
      return;
    }
    const shop = this.shopId;
    const { data, error } = await sb().from("jobs").select("*").eq("shop_id", shop);
    if (shop !== this.shopId) return;
    if (error) {
      this.state = isNetworkError(error) ? "offline" : "error";
    } else {
      const seen = new Set<string>();
      for (const row of data as Job[]) {
        seen.add(row.id);
        this.acceptServer(row);
      }
      // drop clean cached jobs the server no longer returns (e.g. access revoked)
      for (const [id, e] of this.entries) if (!seen.has(id) && !e.dirty && e.base) this.entries.delete(id);
      this.loaded = true;
      if (this.state !== "syncing") this.state = "idle";
    }
    this.persist();
    this.emit();
  }

  /** Save locally right away (works offline), then sync shortly after. */
  save(job: Job, opts: { immediate?: boolean } = {}) {
    const e = this.entries.get(job.id);
    const local = { ...job, updated_at: new Date().toISOString() };
    this.entries.set(job.id, { local, base: e?.base ?? null, dirty: true, conflicts: e?.conflicts });
    this.persist();
    this.emit();
    if (this.timer) clearTimeout(this.timer);
    if (opts.immediate) return this.sync();
    this.timer = setTimeout(() => void this.sync(), 1200);
    return Promise.resolve();
  }

  clearConflicts(id: string) {
    const e = this.entries.get(id);
    if (e) {
      e.conflicts = undefined;
      this.persist();
      this.emit();
    }
  }

  /** Push every dirty job. Safe to call often: concurrent calls coalesce. */
  sync(): Promise<void> {
    if (this.syncing) {
      this.again = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      do {
        this.again = false;
        await this.syncOnce();
      } while (this.again);
    })().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async syncOnce() {
    // Jobs the server rejected (e.g. a gate failed) wait for the next edit instead of retrying forever.
    const dirty = [...this.entries.values()].filter((e) => e.dirty && !e.error);
    if (dirty.length && !navigator.onLine) {
      this.state = "offline";
      this.emit();
      return;
    }
    if (!dirty.length) {
      if (this.state === "syncing") this.state = "idle";
      this.emit();
      return;
    }
    this.state = "syncing";
    this.emit();
    let offline = false;
    let failed = false;
    for (const e of dirty) {
      try {
        await this.push(e);
      } catch (err) {
        if (isNetworkError(err)) {
          offline = true;
          break;
        }
        failed = true;
        const cur = this.entries.get(e.local.id);
        if (cur) cur.error = String((err as Error).message ?? err);
      }
    }
    this.state = offline ? "offline" : failed ? "error" : "idle";
    this.persist();
    this.emit();
  }

  private async push(e: Entry): Promise<void> {
    const db = sb();
    const id = e.local.id;
    if (!e.base) {
      const { data, error } = await db
        .from("jobs")
        .insert({ id, shop_id: e.local.shop_id, ...pick(e.local), status: "open", invoice_number: null, deleted_at: null })
        .select()
        .single();
      if (error && error.code === "23505") {
        // Already inserted by an earlier attempt whose response was lost: treat as base.
        const { data: srv } = await db.from("jobs").select("*").eq("id", id).single();
        if (!srv) throw error;
        const base = normalizeJob(srv as Job);
        const cur = this.entries.get(id)!;
        cur.base = base;
        return this.push(cur);
      }
      if (error) throw error;
      const saved = normalizeJob(data as Job);
      // A status set before first sync (e.g. completed offline) is applied as an update next.
      const latest = this.entries.get(id)!;
      const stillDirty = JSON.stringify(pick(latest.local)) !== JSON.stringify(pick(saved));
      this.entries.set(id, { local: stillDirty ? { ...latest.local, number: saved.number, version: saved.version } : saved, base: saved, dirty: stillDirty });
      if (stillDirty) this.again = true;
      return;
    }

    const snapshotLocal = this.entries.get(id)!.local;
    const { data, error } = await db
      .from("jobs")
      .update(pick(snapshotLocal))
      .eq("id", id)
      .eq("version", e.base.version)
      .select();
    if (error) throw error;
    if (data && data.length) {
      const saved = normalizeJob(data[0] as Job);
      const latest = this.entries.get(id)!;
      const changedSince = latest.local !== snapshotLocal;
      this.entries.set(id, {
        local: changedSince ? { ...latest.local, version: saved.version } : saved,
        base: saved,
        dirty: changedSince,
        conflicts: latest.conflicts,
      });
      if (changedSince) this.again = true;
      return;
    }

    // Version moved on the server: merge.
    const { data: srv, error: e2 } = await db.from("jobs").select("*").eq("id", id).maybeSingle();
    if (e2) throw e2;
    if (!srv) throw new Error("This job is no longer available to you.");
    const server = normalizeJob(srv as Job);
    const { merged, conflicts } = merge3(pick(e.base), pick(snapshotLocal), pick(server));
    const next: Job = { ...server, ...merged };
    this.entries.set(id, {
      local: next,
      base: server,
      dirty: true,
      conflicts: [...(this.entries.get(id)?.conflicts ?? []), ...conflicts],
    });
    this.again = true;
  }
}

export const jobStore = new JobStore();

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void jobStore.sync().then(() => jobStore.refresh()));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void jobStore.sync();
  });
}

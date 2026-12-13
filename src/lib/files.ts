"use client";
// Photos, part invoices and signatures. Files are queued in IndexedDB first, so a photo
// taken with no signal is never lost, then uploaded once the job itself exists on the server.

import { jobStore } from "./store";
import { uid } from "./job";
import { isNetworkError, sb } from "./supabase";
import type { JobPhoto } from "./types";

export const BUCKET = "job-files";

interface Pending {
  id: string;
  shopId: string;
  jobId: string;
  path: string;
  kind: JobPhoto["kind"];
  refId: string | null;
  caption: string;
  blob: Blob;
  createdAt: string;
}

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("shopsheet-files", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pending", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = fn(db.transaction("pending", mode).objectStore("pending"));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

const listeners = new Set<() => void>();
export const onFilesChanged = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const notify = () => listeners.forEach((l) => l());

export async function pendingFor(jobId: string): Promise<Pending[]> {
  const all = await tx<Pending[]>("readonly", (s) => s.getAll() as IDBRequest<Pending[]>);
  return all.filter((p) => p.jobId === jobId);
}

export function extFor(blob: Blob, name = "") {
  const fromName = name.match(/\.[a-z0-9]{2,5}$/i)?.[0];
  if (fromName) return fromName.toLowerCase();
  if (blob.type === "image/png") return ".png";
  if (blob.type === "application/pdf") return ".pdf";
  return ".jpg";
}

/** Shrink phone photos (often 4–8 MB) to ~1600 px JPEG before storing or uploading. */
export async function shrinkImage(file: Blob, max = 1600): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1_500_000) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b ?? file), "image/jpeg", 0.82));
  } catch {
    return file;
  }
}

export async function queueFile(opts: {
  shopId: string; jobId: string; blob: Blob; name?: string;
  kind: JobPhoto["kind"]; refId?: string | null; caption?: string;
}): Promise<string> {
  const id = uid();
  const path = `${opts.shopId}/${opts.jobId}/${opts.kind}-${id}${extFor(opts.blob, opts.name)}`;
  await tx("readwrite", (s) =>
    s.put({
      id, shopId: opts.shopId, jobId: opts.jobId, path, kind: opts.kind,
      refId: opts.refId ?? null, caption: opts.caption ?? "", blob: opts.blob, createdAt: new Date().toISOString(),
    } satisfies Pending),
  );
  notify();
  void flushFiles();
  return path;
}

let flushing = false;
export async function flushFiles() {
  if (flushing || typeof indexedDB === "undefined") return;
  flushing = true;
  try {
    const all = await tx<Pending[]>("readonly", (s) => s.getAll() as IDBRequest<Pending[]>);
    for (const p of all) {
      // The photo row references the job, so wait until the job has reached the server.
      if (!jobStore.entry(p.jobId)?.base) continue;
      const up = await sb().storage.from(BUCKET).upload(p.path, p.blob, { contentType: p.blob.type || undefined, upsert: true });
      if (up.error) {
        if (isNetworkError(up.error)) break;
        continue;
      }
      const ins = await sb().from("job_photos").upsert({
        id: p.id, shop_id: p.shopId, job_id: p.jobId, storage_path: p.path,
        kind: p.kind, ref_id: p.refId, caption: p.caption,
      });
      if (ins.error) {
        if (isNetworkError(ins.error)) break;
        continue;
      }
      await tx("readwrite", (s) => s.delete(p.id));
      notify();
    }
  } catch {
    /* retry on next trigger */
  } finally {
    flushing = false;
  }
}

const urlCache = new Map<string, { url: string; exp: number }>();
export async function signedUrl(path: string): Promise<string | null> {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data } = await sb().storage.from(BUCKET).createSignedUrl(path, 3600);
  if (!data?.signedUrl) return null;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

/** Local blob for a file still waiting to upload (so signatures/photos show offline). */
export async function pendingBlob(path: string): Promise<Blob | null> {
  const all = await tx<Pending[]>("readonly", (s) => s.getAll() as IDBRequest<Pending[]>);
  return all.find((p) => p.path === path)?.blob ?? null;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flushFiles());
  // A job reaching the server can unblock its queued photos; debounce so typing doesn't hammer IndexedDB.
  let t: ReturnType<typeof setTimeout> | null = null;
  jobStore.subscribe(() => {
    if (t) clearTimeout(t);
    t = setTimeout(() => void flushFiles(), 2000);
  });
}

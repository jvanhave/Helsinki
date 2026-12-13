"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, Modal } from "./ui";
import { onFilesChanged, pendingBlob, pendingFor, queueFile, shrinkImage, signedUrl } from "@/lib/files";
import { sb } from "@/lib/supabase";
import type { JobPhoto } from "@/lib/types";

interface Shown { key: string; url: string; caption: string; pending: boolean; kind: JobPhoto["kind"]; id?: string }

/** Photos for a job: server photos plus ones still waiting to upload from this device. */
export function usePhotos(jobId: string) {
  const [items, setItems] = useState<Shown[]>([]);
  const load = useCallback(async () => {
    const out: Shown[] = [];
    try {
      for (const p of await pendingFor(jobId)) {
        if (p.kind === "signature") continue;
        out.push({ key: p.id, url: URL.createObjectURL(p.blob), caption: p.caption, pending: true, kind: p.kind });
      }
    } catch { /* IndexedDB unavailable */ }
    const { data } = await sb().from("job_photos").select("*").eq("job_id", jobId).is("deleted_at", null).order("created_at");
    for (const p of (data ?? []) as JobPhoto[]) {
      if (p.kind === "signature" || out.some((o) => o.key === p.id)) continue;
      const url = await signedUrl(p.storage_path);
      if (url) out.push({ key: p.id, id: p.id, url, caption: p.caption, pending: false, kind: p.kind });
    }
    setItems(out);
  }, [jobId]);
  useEffect(() => {
    void load();
    return onFilesChanged(() => void load());
  }, [load]);
  return { items, reload: load };
}

export function PhotoSection({ shopId, jobId, disabled, canDelete }: { shopId: string; jobId: string; disabled?: boolean; canDelete: boolean }) {
  const { items, reload } = usePhotos(jobId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<Shown | null>(null);
  const [drag, setDrag] = useState(false);

  const add = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    setBusy(true);
    for (const f of Array.from(files)) {
      if (!f.type.startsWith("image/")) continue;
      await queueFile({ shopId, jobId, blob: await shrinkImage(f), name: f.name, kind: "photo" });
    }
    setBusy(false);
    void reload();
  };

  const remove = async (s: Shown) => {
    if (!s.id || !confirm("Remove this photo from the job?")) return;
    await sb().from("job_photos").update({ deleted_at: new Date().toISOString() }).eq("id", s.id);
    setView(null);
    void reload();
  };

  return (
    <section className="card" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void add(e.dataTransfer.files); }}
      style={drag ? { outline: "3px dashed var(--accent)" } : undefined}>
      <header><h2 className="section-title">Photos <span className="count">{items.length || ""}</span></h2></header>
      {items.length > 0 && (
        <div className="photos">
          {items.map((p) => (
            <button key={p.key} className="ph" onClick={() => setView(p)} style={{ padding: 0, border: 0, cursor: "pointer" }} aria-label={p.caption || "Photo"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.caption || "Job photo"} loading="lazy" />
              {p.pending && <span className="tag pill warn">Waiting to upload</span>}
              {p.kind === "part_invoice" && <span className="tag pill open">Part invoice</span>}
            </button>
          ))}
        </div>
      )}
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
      <button className="btn" disabled={disabled || busy} onClick={() => input.current?.click()}>
        <Icon.camera /> {busy ? "Saving…" : "Add photos"}
      </button>
      <p className="muted small">Take new photos or pick several from your library. With no signal, they&apos;re kept on this phone and upload later.</p>
      {view && (
        <Modal title={view.caption || "Photo"} onClose={() => setView(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={view.url} alt={view.caption || "Job photo"} style={{ width: "100%", borderRadius: 10 }} />
          <div className="row">
            <a className="btn" href={view.url} target="_blank" rel="noreferrer">Open full size</a>
            {canDelete && view.id && <button className="btn danger" onClick={() => remove(view)}>Remove</button>}
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Shows a stored signature, from the server or from the local upload queue. */
export function useFileUrl(path: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let objectUrl: string | null = null;
    (async () => {
      if (!path) return setUrl(null);
      const local = await pendingBlob(path).catch(() => null);
      if (local) {
        objectUrl = URL.createObjectURL(local);
        if (live) setUrl(objectUrl);
        return;
      }
      const u = await signedUrl(path);
      if (live) setUrl(u);
    })();
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  return url;
}

export function SignaturePad({ onSave, disabled }: { onSave: (png: Blob) => void; disabled?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
  };

  return (
    <div className="stack">
      <canvas ref={canvas} className="sigpad" aria-label="Signature area: sign with your finger"
        onPointerDown={(e) => {
          if (disabled) return;
          drawing.current = true;
          canvas.current!.setPointerCapture(e.pointerId);
          const ctx = canvas.current!.getContext("2d")!;
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvas.current!.getContext("2d")!;
          const p = pos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          setEmpty(false);
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)} />
      <div className="row">
        <button type="button" className="btn" onClick={clear} disabled={disabled || empty}>Clear</button>
        <button type="button" className="btn primary grow" disabled={disabled || empty}
          onClick={() => canvas.current!.toBlob((b) => b && onSave(b), "image/png")}>Save signature</button>
      </div>
    </div>
  );
}

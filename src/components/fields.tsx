"use client";
import { useEffect, useRef, useState } from "react";
import { Icon, Modal, useOnline } from "./ui";
import { checkVin, decodeVin, normalizeVin, type DecodedVin } from "@/lib/vin";

// ------------------------------------------------------------------ VIN field

export function VinField({ value, onChange, onDecoded, disabled }: {
  value: string;
  onChange: (v: string) => void;
  onDecoded: (d: DecodedVin) => void;
  disabled?: boolean;
}) {
  const [scan, setScan] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const [decodeMsg, setDecodeMsg] = useState<string | null>(null);
  const online = useOnline();
  const check = checkVin(value);
  const lastDecoded = useRef<string>("");

  const decode = async (vin: string, auto = false) => {
    if (!online || lastDecoded.current === vin) return;
    lastDecoded.current = vin;
    setDecoding(true);
    setDecodeMsg(null);
    const d = await decodeVin(vin);
    setDecoding(false);
    if (d) {
      onDecoded(d);
      setDecodeMsg(`Decoded: ${[d.year, d.make, d.model].filter(Boolean).join(" ")}`);
    } else if (!auto) setDecodeMsg("Couldn't decode this VIN. Enter year/make/model by hand.");
  };

  // Auto-decode as soon as a VIN passes its check digit.
  useEffect(() => {
    if (check?.ok) void decode(check.vin, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check?.ok, check?.vin]);

  return (
    <div className="field" style={{ display: "grid", gap: 6 }}>
      <label htmlFor="vin" style={{ fontWeight: 600, fontSize: ".9rem" }}>VIN</label>
      <div className="input-wrap">
        <input id="vin" value={value} disabled={disabled} autoCapitalize="characters" autoComplete="off" spellCheck={false}
          inputMode="text" maxLength={24} placeholder="17 characters"
          aria-invalid={check && !check.ok ? true : undefined}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          onBlur={() => value && onChange(normalizeVin(value))} />
        <button type="button" className="btn icon" disabled={disabled} onClick={() => setScan(true)} aria-label="Scan VIN barcode"><Icon.scan /></button>
      </div>
      {check && !check.ok && <span className="small" style={{ color: "var(--warn)" }}>⚠ {check.warning}</span>}
      {check?.ok && <span className="small" style={{ color: "var(--ok)" }}>✓ Valid VIN{decoding ? " · decoding…" : ""}</span>}
      {decodeMsg && <span className="small muted">{decodeMsg}</span>}
      {check?.ok && !online && <span className="small muted">Offline: year/make/model will decode when you have signal.</span>}
      {scan && (
        <BarcodeScanner
          onClose={() => setScan(false)}
          onResult={(text) => {
            setScan(false);
            onChange(normalizeVin(text));
          }}
        />
      )}
    </div>
  );
}

// ----------------------------------------------------------- barcode scanner

type Detector = (src: HTMLVideoElement, canvas: HTMLCanvasElement) => Promise<string | null>;

async function makeDetector(): Promise<Detector> {
  // Native BarcodeDetector exists on Chrome/Android but not on iPhone Safari,
  // so fall back to ZXing compiled to WebAssembly (self-hosted, works offline).
  const BD = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (BD) {
    try {
      const det = new BD({ formats: ["code_39", "code_128", "data_matrix", "qr_code", "pdf417"] });
      return async (video) => (await det.detect(video))[0]?.rawValue ?? null;
    } catch {
      /* fall through to wasm */
    }
  }
  const z = await import("zxing-wasm/reader");
  z.prepareZXingModule({
    overrides: { locateFile: (p: string, prefix: string) => (p.endsWith(".wasm") ? "/zxing_reader.wasm" : prefix + p) },
  });
  return async (video, canvas) => {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(video, 0, 0, w, h);
    const res = await z.readBarcodes(ctx.getImageData(0, 0, w, h), {
      formats: ["Code39", "Code128", "DataMatrix", "QRCode", "PDF417"],
      tryHarder: true,
      maxNumberOfSymbols: 1,
    });
    return res[0]?.text ?? null;
  };
}

/** Pull a VIN out of whatever the barcode contains (door stickers often add a prefix). */
function extractVin(raw: string): string | null {
  const s = normalizeVin(raw);
  if (s.length === 17) return s;
  const m = raw.toUpperCase().match(/[A-HJ-NPR-Z0-9]{17}/);
  return m ? m[0] : s.length >= 11 ? s : null;
}

export function BarcodeScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [status, setStatus] = useState("Starting camera…");
  // Keep the latest callback without restarting the camera when the parent re-renders.
  const cb = useRef(onResult);
  cb.current = onResult;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (stop) return;
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setStatus("Loading scanner…");
        const detect = await makeDetector();
        setStatus("Point at the VIN barcode on the door-jamb sticker. Hold steady, about 6 in away.");
        while (!stop) {
          const raw = await detect(v, canvas.current!).catch(() => null);
          const vin = raw ? extractVin(raw) : null;
          if (vin) {
            navigator.vibrate?.(60);
            cb.current(vin);
            return;
          }
          await new Promise((r) => setTimeout(r, 120));
        }
      } catch (e) {
        const name = (e as Error).name;
        setErr(name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access in your browser settings, or type the VIN."
          : `Camera unavailable (${(e as Error).message}). Type the VIN instead.`);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <Modal title="Scan VIN" onClose={onClose}>
      <div className="scanner">
        <video ref={video} playsInline muted />
        <canvas ref={canvas} hidden />
      </div>
      {err ? <div className="banner bad">{err}</div> : <p className="muted small">{status}</p>}
    </Modal>
  );
}

// ------------------------------------------------------------------ dictation

type SR = {
  continuous: boolean; interimResults: boolean; lang: string;
  start: () => void; stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
};
const getSR = (): (new () => SR) | null => {
  const w = globalThis as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Spoken punctuation → symbols ("comma", "period", "new line"). */
function punctuate(t: string) {
  return t
    .replace(/\s*\b(comma)\b/gi, ",")
    .replace(/\s*\b(period|full stop)\b/gi, ".")
    .replace(/\s*\bquestion mark\b/gi, "?")
    .replace(/\s*\bnew line\b\s*/gi, "\n");
}

/**
 * Textarea with a dictation button. Browser speech recognition is unreliable on some
 * phones (and needs signal), so it fails soft: the keyboard's own mic key always works.
 */
export function DictateArea({ value, onChange, placeholder, disabled, rows = 3, id, label }: {
  value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean; rows?: number; id: string; label: string;
}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const rec = useRef<SR | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const wanted = useRef(false);
  const restarts = useRef(0);

  useEffect(() => () => { wanted.current = false; rec.current?.stop(); }, []);

  const toggle = () => {
    if (listening) {
      wanted.current = false;
      rec.current?.stop();
      return;
    }
    const Ctor = getSR();
    if (!Ctor) {
      setHint("Voice typing isn't available in this browser. Tap the text box and use your keyboard's 🎤 key instead.");
      return;
    }
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-US";
    r.onresult = (e) => {
      let fin = "", mid = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) fin += res[0].transcript;
        else mid += res[0].transcript;
      }
      if (fin.trim()) {
        restarts.current = 0;
        const cur = valueRef.current;
        const sep = cur && !/[\s\n]$/.test(cur) ? " " : "";
        onChange(cur + sep + punctuate(fin.trim()));
      }
      setInterim(mid);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        wanted.current = false;
        setHint("Microphone blocked. Allow it in browser settings, or use the keyboard's 🎤 key.");
      } else if (e.error === "network") {
        wanted.current = false;
        setHint("Voice typing needs signal in this browser. Use the keyboard's 🎤 key (works offline on most phones).");
      }
    };
    r.onend = () => {
      setInterim("");
      // Browsers end sessions after silence; quietly restart a few times while the user still wants it.
      if (wanted.current && restarts.current < 5) {
        restarts.current++;
        try { r.start(); return; } catch { /* fall through */ }
      }
      wanted.current = false;
      setListening(false);
    };
    rec.current = r;
    wanted.current = true;
    restarts.current = 0;
    setHint(null);
    try {
      r.start();
      setListening(true);
    } catch {
      setHint("Couldn't start voice typing. Use the keyboard's 🎤 key.");
    }
  };

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <label htmlFor={id} style={{ fontWeight: 600, fontSize: ".9rem" }}>{label}</label>
      <div className="input-wrap">
        <textarea id={id} rows={rows} value={value + (interim ? (value ? " " : "") + interim : "")} disabled={disabled}
          placeholder={placeholder} onChange={(e) => onChange(e.target.value)} readOnly={listening} />
        <button type="button" className={`btn icon ${listening ? "listening" : ""}`} disabled={disabled}
          onClick={toggle} aria-pressed={listening} aria-label={listening ? "Stop voice typing" : "Voice typing"}>
          <Icon.mic />
        </button>
      </div>
      {listening && <span className="small" style={{ color: "var(--bad)" }}>● Listening. Say &quot;comma&quot; or &quot;period&quot; for punctuation. Tap the mic to stop.</span>}
      {hint && <span className="small muted">{hint}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- simple input

export function Field({ label, hint, ...rest }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      {label}
      {hint && <span className="hint">{hint}</span>}
      <input {...rest} />
    </label>
  );
}

export function NumField({ label, value, onChange, step = "any", min = 0, ...rest }: {
  label: string; value: number; onChange: (n: number) => void; step?: string; min?: number;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [txt, setTxt] = useState(value ? String(value) : "");
  useEffect(() => {
    if (Number(txt) !== value) setTxt(value ? String(value) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <label className="field">
      {label}
      <input type="number" inputMode="decimal" step={step} min={min} value={txt} {...rest}
        onChange={(e) => {
          setTxt(e.target.value);
          const n = parseFloat(e.target.value);
          onChange(Number.isFinite(n) ? n : 0);
        }} />
    </label>
  );
}

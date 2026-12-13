import type { JobData } from "./types";

// Turns a tech's shorthand into invoice-ready sentences. Deterministic and offline, so it
// always works at the truck. (An AI rewrite can be layered on later; this stays the fallback.)

const SHORTHAND: [RegExp, string][] = [
  [/\br\s*&\s*r\b/gi, "removed and replaced"],
  [/\br\s*&\s*i\b/gi, "removed and installed"],
  [/\brepl\.?\b/gi, "replaced"],
  [/\bckd\b/gi, "checked"],
  [/\bck\b/gi, "check"],
  [/\bdiag\.?\b/gi, "diagnosed"],
  [/\binsp\.?\b/gi, "inspected"],
  [/\binst\.?\b/gi, "installed"],
  [/\badj\.?\b/gi, "adjusted"],
  [/\bchg\.?\b/gi, "changed"],
  [/\btrbl\s*sht\b/gi, "troubleshot"],
  [/\bPM\b/g, "preventive maintenance (PM)"],
  [/\breefer\b/gi, "refrigeration unit"],
  [/\bds\b/gi, "driver side"],
  [/\bps\b/gi, "passenger side"],
  [/\blf\b/gi, "left front"],
  [/\brf\b/gi, "right front"],
  [/\blr\b/gi, "left rear"],
  [/\brr\b/gi, "right rear"],
  [/\bfrt\b/gi, "front"],
  [/\bassy\b/gi, "assembly"],
  [/\bbrk\b/gi, "brake"],
  [/\bflt\b/gi, "filter"],
  [/\bcel\b/gi, "check engine light"],
  [/\babs\b/g, "ABS"],
  [/\bdef\b/gi, "DEF"],
  [/\bdpf\b/gi, "DPF"],
  [/\begr\b/gi, "EGR"],
  [/\bscr\b/gi, "SCR"],
  [/\becm\b/gi, "ECM"],
  [/\bchaffed\b/gi, "chafed"],
  [/\bthru\b/gi, "through"],
  [/\bw\/o\b/gi, "without"],
  [/\bw\//gi, "with "],
  [/\bwont\b/gi, "will not"],
  [/\bcant\b/gi, "cannot"],
  [/\bok\b/gi, "operating normally"],
];

export function polish(raw: string): string {
  let t = (raw ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim().replace(/\s+/g, " ");
  if (!t) return "";
  for (const [re, rep] of SHORTHAND) t = t.replace(re, rep);
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(t) ? t : t + ".";
}

const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const noDot = (s: string) => s.replace(/\.$/, "");

/** Invoice description text, one paragraph per complaint / service, ready to paste. */
export function compileInvoiceText(d: JobData): string {
  const out: string[] = [];
  d.complaints.forEach((c) => {
    if (!c.text.trim() && !c.correction.trim()) return;
    const parts: string[] = [];
    if (c.text.trim()) parts.push(`Customer states ${lc(noDot(polish(c.text)))}.`);
    if (c.cause.trim()) parts.push(`Found ${lc(noDot(polish(c.cause)))}.`);
    if (c.correction.trim()) parts.push(polish(c.correction));
    const parts4c = d.parts.filter((p) => p.complaintId === c.id && p.name.trim());
    if (parts4c.length) parts.push(`Parts: ${parts4c.map((p) => `${p.qty} × ${p.name.trim()}`).join(", ")}.`);
    out.push(parts.join(" "));
  });
  d.labor
    .filter((l) => l.kind === "service")
    .forEach((l) => out.push(l.invoiceText?.trim() || polish(l.description)));
  d.labor
    .filter((l) => l.kind === "general" && l.description.trim())
    .forEach((l) => out.push(polish(l.description)));
  if (d.recommendations.trim()) out.push(`Recommendations: ${polish(d.recommendations)}`);
  return out.join("\n\n");
}

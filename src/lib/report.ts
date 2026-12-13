import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import { computeTotals, money } from "./pricing";
import { mileageLabel } from "./workflow";
import type { Job, Shop } from "./types";

// Customer Service Report: what was wrong, what was found, what was done, plus totals.
// Built with pdf-lib so text wraps and pages break properly. Standard fonts only support
// WinAnsi characters, so text is sanitized first.

const ascii = (s: string) =>
  (s ?? "")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/×/g, "x")
    .replace(/[^\x20-\x7E\n]/g, "");

export async function buildReport(job: Job, shop: Shop, opts: { signaturePng?: ArrayBuffer | null; techNames?: string[] } = {}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 48;
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.07, 0.09, 0.15), muted = rgb(0.35, 0.38, 0.45), line = rgb(0.82, 0.84, 0.87), accent = rgb(0.76, 0.25, 0.05);

  const ensure = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  const wrap = (text: string, f: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    for (const para of ascii(text).split("\n")) {
      let cur = "";
      for (const word of para.split(/\s+/)) {
        const t = cur ? `${cur} ${word}` : word;
        if (f.widthOfTextAtSize(t, size) > width && cur) {
          out.push(cur);
          cur = word;
        } else cur = t;
      }
      out.push(cur);
    }
    return out;
  };
  const text = (s: string, o: { x?: number; size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; width?: number; gap?: number } = {}) => {
    const size = o.size ?? 10, f = o.f ?? font, x = o.x ?? M, width = o.width ?? W - M - x;
    for (const l of wrap(s, f, size, width)) {
      ensure(size + 4);
      page.drawText(l, { x, y: y - size, size, font: f, color: o.color ?? ink });
      y -= size + (o.gap ?? 4);
    }
  };
  const rule = () => {
    ensure(12);
    y -= 4;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: line });
    y -= 8;
  };
  const heading = (s: string) => {
    ensure(40);
    y -= 8;
    text(s.toUpperCase(), { f: bold, size: 9, color: accent, gap: 6 });
  };
  const kv = (pairs: [string, string][]) => {
    const colW = (W - 2 * M) / 2;
    const filled = pairs.filter(([, v]) => v && v.trim());
    for (let i = 0; i < filled.length; i += 2) {
      ensure(28);
      const top = y;
      filled.slice(i, i + 2).forEach(([k, v], j) => {
        page.drawText(ascii(k), { x: M + j * colW, y: top - 8, size: 7.5, font: bold, color: muted });
        page.drawText(ascii(v).slice(0, 60), { x: M + j * colW, y: top - 20, size: 10, font, color: ink });
      });
      y = top - 28;
    }
  };

  const d = job.data;
  // Header
  page.drawText(ascii(shop.name), { x: M, y: y - 18, size: 18, font: bold, color: ink });
  const contact = [shop.phone, shop.email].filter(Boolean).join("  |  ");
  page.drawText("Customer Service Report", { x: W - M - bold.widthOfTextAtSize("Customer Service Report", 12), y: y - 16, size: 12, font: bold, color: accent });
  y -= 26;
  if (shop.address) text(shop.address, { size: 9, color: muted, gap: 2 });
  if (contact) text(contact, { size: 9, color: muted, gap: 2 });
  rule();

  kv([
    ["CUSTOMER", d.customerName],
    ["JOB #", job.number ? String(job.number) : ""],
    ["DATE", new Date(job.completed_at ?? job.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })],
    ["INVOICE #", job.invoice_number ?? ""],
    ["UNIT #", d.unit.unitNumber],
    ["TRAILER #", d.unit.trailerUnitNumber],
    ["VEHICLE", [d.unit.year, d.unit.make, d.unit.model].filter(Boolean).join(" ")],
    ["VIN", d.unit.vin],
    [mileageLabel(d.unit.unitType).toUpperCase(), d.unit.mileage ? Number(d.unit.mileage.replace(/,/g, "")).toLocaleString("en-US") : ""],
    ["LOCATION", d.location],
    ["DRIVER", [d.driver.name, d.driver.phone].filter(Boolean).join(", ")],
    ["REFERENCE / PO", d.referenceNumber],
    ["TECHNICIAN", (opts.techNames ?? []).join(", ")],
  ]);

  const complaints = d.complaints.filter((c) => c.text.trim() || c.correction.trim());
  if (complaints.length) {
    heading("Work performed");
    complaints.forEach((c, i) => {
      ensure(48);
      text(`${i + 1}. ${c.text.trim() || "Service"}`, { f: bold, size: 10.5 });
      if (c.cause.trim()) text(`Cause: ${c.cause.trim()}`, { x: M + 14 });
      if (c.correction.trim()) text(`Correction: ${c.correction.trim()}`, { x: M + 14 });
      y -= 4;
    });
  }
  const services = d.labor.filter((l) => l.kind === "service");
  if (services.length) {
    heading("Services");
    services.forEach((s) => text(`- ${s.description}`));
  }
  if (d.checklist.length) {
    heading("Inspection");
    const fails = d.checklist.filter((c) => c.status === "fail");
    const passes = d.checklist.filter((c) => c.status === "pass").map((c) => c.label);
    if (passes.length) text(`Passed: ${passes.join(", ")}`);
    fails.forEach((c) => text(`Needs attention: ${c.label}${c.note ? ` - ${c.note}` : ""}`, { color: rgb(0.7, 0.1, 0.1) }));
  }
  if (d.recommendations.trim()) {
    heading("Recommendations");
    text(d.recommendations);
  }

  const t = computeTotals(d);
  heading("Charges");
  const row = (label: string, val: string, b = false) => {
    ensure(16);
    page.drawText(ascii(label), { x: M, y: y - 10, size: 10, font: b ? bold : font, color: ink });
    page.drawText(val, { x: W - M - (b ? bold : font).widthOfTextAtSize(val, 10), y: y - 10, size: 10, font: b ? bold : font, color: ink });
    y -= 15;
  };
  t.lines.parts.forEach((p) => row(`${p.qty} x ${p.name}`, money(p.amount)));
  row(`Labor (${t.laborHours.toFixed(2)} hr)`, money(t.labor));
  if (t.supplies) row("Shop supplies", money(t.supplies));
  if (t.tax) row(`Tax (${d.pricing.taxRatePct}%)`, money(t.tax));
  rule();
  row("Total", money(t.total), true);

  if (d.signature.path && opts.signaturePng) {
    heading("Customer signature");
    const img = await pdf.embedPng(opts.signaturePng);
    const h = 60, w = (img.width / img.height) * h;
    ensure(h + 30);
    page.drawImage(img, { x: M, y: y - h, width: Math.min(w, 240), height: h });
    y -= h + 4;
    text(`${d.signature.signerName}${d.signature.signedAt ? `, ${new Date(d.signature.signedAt).toLocaleString("en-US")}` : ""}`, { size: 9, color: muted });
  }

  pdf.getPages().forEach((p, i, all) => {
    p.drawText(`Page ${i + 1} of ${all.length}`, { x: W - M - 50, y: 24, size: 8, font, color: muted });
  });
  return pdf.save();
}

export function reportFileName(job: Job) {
  const unit = (job.data.unit.unitNumber || "unit").replace(/[^\w-]+/g, "-");
  return `Service-Report-${job.number ?? "new"}-${unit}.pdf`;
}

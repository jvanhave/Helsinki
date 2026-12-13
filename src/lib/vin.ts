// VIN helpers. 17-character VINs (model year 1981+) carry a check digit in position 9,
// computed per 49 CFR 565.15. Older or non-North-American units may not validate, so a
// failed check is a warning for the tech to re-read the plate, never a hard block.

const TRANSLIT: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/** Uppercase, strip spaces/dashes and a leading "VIN" label, map look-alike O/I/Q. */
export function normalizeVin(raw: string): string {
  return (raw ?? "")
    .toUpperCase()
    .replace(/^[^A-Z0-9]*VIN[^A-Z0-9]*/, "")
    .replace(/[^A-Z0-9]/g, "")
    .replace(/O/g, "0")
    .replace(/[IQ]/g, (c) => (c === "I" ? "1" : "0"));
}

export function vinCheckDigit(vin: string): string | null {
  if (vin.length !== 17) return null;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    const v = /\d/.test(c) ? Number(c) : TRANSLIT[c];
    if (v === undefined) return null;
    sum += v * WEIGHTS[i];
  }
  const r = sum % 11;
  return r === 10 ? "X" : String(r);
}

export type VinCheck =
  | { ok: true; vin: string }
  | { ok: false; vin: string; warning: string };

export function checkVin(raw: string): VinCheck | null {
  const vin = normalizeVin(raw);
  if (!vin) return null;
  if (vin.length !== 17)
    return { ok: false, vin, warning: `${vin.length} of 17 characters. Pre-1981 and some trailer VINs are shorter; double-check the plate.` };
  const expected = vinCheckDigit(vin);
  if (expected !== vin[8])
    return { ok: false, vin, warning: "Check digit doesn't match. One character is probably misread; compare with the door plate." };
  return { ok: true, vin };
}

/** Model year from position 10 (30-year cycle; position 7 alpha = 2010+ for light vehicles). */
export function vinModelYear(vin: string): number | null {
  const codes = "ABCDEFGHJKLMNPRSTVWXY123456789";
  const i = codes.indexOf(vin[9]);
  if (vin.length !== 17 || i < 0) return null;
  const base = 1980 + i;
  const current = new Date().getFullYear() + 1;
  // Pick the most recent cycle that is not in the future.
  return base + 30 <= current ? base + 30 : base;
}

export interface DecodedVin {
  year: string;
  make: string;
  model: string;
}

/**
 * Decode with NHTSA vPIC (free US government API, no key).
 * Returns null when offline or when the VIN is unknown; the tech then types the fields.
 */
export async function decodeVin(vin: string, signal?: AbortSignal): Promise<DecodedVin | null> {
  try {
    const r = await fetch(
      `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(vin)}?format=json`,
      { signal },
    );
    if (!r.ok) return null;
    const j = await r.json();
    const row = j?.Results?.[0];
    if (!row) return null;
    const out = {
      year: String(row.ModelYear ?? "").trim(),
      make: titleCase(String(row.Make ?? "").trim()),
      model: String(row.Model ?? "").trim(),
    };
    return out.year || out.make || out.model ? out : null;
  } catch {
    return null;
  }
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

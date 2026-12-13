// Three-way merge for offline edits.
//
// The device remembers the version it started editing from (`base`). When it syncs and
// the server copy (`theirs`) changed meanwhile, we merge field by field instead of
// overwriting the whole job:
//   * a field changed on only one side takes that side's value;
//   * arrays of objects with an `id` (complaints, labor, parts...) merge per item, so two
//     techs adding different parts both keep their parts;
//   * the same field changed differently on both sides is a conflict: the device's value
//     wins (it is what the person in front of the truck just typed) and the path is
//     reported so the UI can tell them.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface MergeResult<T> {
  merged: T;
  conflicts: string[];
}

const isObj = (v: unknown): v is Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isIdArray = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === "string");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function merge3<T>(base: T, mine: T, theirs: T): MergeResult<T> {
  const conflicts: string[] = [];
  const merged = mergeValue(base as Json, mine as Json, theirs as Json, "", conflicts) as T;
  return { merged, conflicts };
}

function mergeValue(base: Json | undefined, mine: Json | undefined, theirs: Json | undefined, path: string, conflicts: string[]): Json | undefined {
  if (same(mine, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (same(base, theirs)) return mine;

  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {};
    const out: Record<string, Json> = {};
    for (const k of new Set([...Object.keys(b), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const v = mergeValue(b[k], mine[k], theirs[k], path ? `${path}.${k}` : k, conflicts);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  if (isIdArray(mine) && isIdArray(theirs)) {
    const b = isIdArray(base) ? base : [];
    const byId = (arr: { id: string }[]) => new Map(arr.map((x) => [x.id, x as Json]));
    const bm = byId(b), mm = byId(mine), tm = byId(theirs);
    // Order: mine first (what the user sees), then items only the server added.
    const order = [...mine.map((x) => x.id), ...theirs.map((x) => x.id).filter((id) => !mm.has(id))];
    const out: Json[] = [];
    for (const id of order) {
      const v = mergeValue(bm.get(id), mm.get(id), tm.get(id), `${path}[${id}]`, conflicts);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  // Item deleted on one side, edited on the other: keep the edit (safer than losing work).
  if (mine === undefined) return theirs;
  if (theirs === undefined) return mine;

  conflicts.push(path || "(root)");
  return mine;
}

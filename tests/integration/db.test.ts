// Runs against a local Supabase stack (`npm run db:start`), proving the security model
// holds when the REST API is called directly, i.e. without the app's UI checks.
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

const URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON = process.env.SUPABASE_ANON_KEY!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });

async function user(email: string): Promise<{ id: string; db: SupabaseClient }> {
  const password = "test-password-123";
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = createClient(URL, ANON, { auth: { persistSession: false } });
  const s = await db.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { id: data.user.id, db };
}

const run = randomUUID().slice(0, 8);
let owner: Awaited<ReturnType<typeof user>>;
let tech: Awaited<ReturnType<typeof user>>;
let outsider: Awaited<ReturnType<typeof user>>;
let shopId: string;
let otherShopId: string;

const completeData = {
  unit: { unitType: "truck", vin: "1FUJGLDR5CLBP8834", mileage: "412300" },
  signature: { required: false },
};

beforeAll(async () => {
  owner = await user(`owner-${run}@example.test`);
  tech = await user(`tech-${run}@example.test`);
  outsider = await user(`outsider-${run}@example.test`);
  const a = await owner.db.rpc("create_shop", { p_name: "Shop A", p_display_name: "Owner A" });
  expect(a.error).toBeNull();
  shopId = a.data as string;
  const b = await outsider.db.rpc("create_shop", { p_name: "Shop B", p_display_name: "Owner B" });
  otherShopId = b.data as string;
  const m = await admin.from("memberships").insert({ shop_id: shopId, user_id: tech.id, role: "tech", display_name: "Tech" });
  expect(m.error).toBeNull();
});

async function newJob(db: SupabaseClient, extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  const r = await db.from("jobs").insert({ id, shop_id: shopId, data: {}, ...extra }).select().single();
  return { id, ...r };
}

describe("shop isolation", () => {
  it("seeds default presets for a new shop", async () => {
    const { data } = await owner.db.from("service_presets").select("label").eq("shop_id", shopId);
    expect(data!.length).toBe(4);
  });

  it("outsiders cannot read or write another shop's jobs", async () => {
    const { id } = await newJob(owner.db);
    const read = await outsider.db.from("jobs").select("id").eq("id", id);
    expect(read.data).toEqual([]);
    const ins = await outsider.db.from("jobs").insert({ id: randomUUID(), shop_id: shopId });
    expect(ins.error).not.toBeNull();
    const upd = await outsider.db.from("jobs").update({ data: { hacked: true } }).eq("id", id).select();
    expect(upd.data).toEqual([]);
  });

  it("cannot attach a job to another shop's customer", async () => {
    const c = await outsider.db.from("customers").insert({ shop_id: otherShopId, name: "B cust" }).select().single();
    const r = await newJob(owner.db, { customer_id: c.data!.id });
    expect(r.error?.message).toMatch(/another shop/);
  });

  it("assigns sequential job numbers per shop", async () => {
    const a = await newJob(owner.db);
    const b = await newJob(tech.db);
    expect(b.data!.number).toBe(a.data!.number + 1);
  });

  it("storage objects are scoped to the shop folder", async () => {
    const path = `${shopId}/${randomUUID()}/x.txt`;
    const up = await tech.db.storage.from("job-files").upload(path, new Blob(["hi"]));
    expect(up.error).toBeNull();
    const steal = await outsider.db.storage.from("job-files").download(path);
    expect(steal.error).not.toBeNull();
    const plant = await outsider.db.storage.from("job-files").upload(`${shopId}/x/evil.txt`, new Blob(["x"]));
    expect(plant.error).not.toBeNull();
  });
});

describe("role limits for techs", () => {
  it("tech cannot change pricing settings", async () => {
    const r = await tech.db.from("shops").update({ parts_markup_pct: 0 }).eq("id", shopId).select();
    expect(r.data).toEqual([]);
    const s = await admin.from("shops").select("parts_markup_pct").eq("id", shopId).single();
    expect(Number(s.data!.parts_markup_pct)).toBe(20);
  });

  it("tech cannot set a customer labor rate, admin can", async () => {
    const c = await tech.db.from("customers").insert({ shop_id: shopId, name: `Cust ${run}` }).select().single();
    expect(c.error).toBeNull();
    const t = await tech.db.from("customers").update({ labor_rate: 1 }).eq("id", c.data!.id);
    expect(t.error?.message).toMatch(/admin/);
    const o = await owner.db.from("customers").update({ labor_rate: 150 }).eq("id", c.data!.id);
    expect(o.error).toBeNull();
  });

  it("nobody can hard-delete; only admins soft-delete", async () => {
    const { id } = await newJob(tech.db);
    const del = await owner.db.from("jobs").delete().eq("id", id).select();
    expect(del.data).toEqual([]);
    const soft = await tech.db.from("jobs").update({ deleted_at: new Date().toISOString() }).eq("id", id);
    expect(soft.error?.message).toMatch(/admin/);
    const ok = await owner.db.from("jobs").update({ deleted_at: new Date().toISOString() }).eq("id", id);
    expect(ok.error).toBeNull();
  });

  it("tech cannot change memberships or promote themselves", async () => {
    const r = await tech.db.from("memberships").update({ role: "owner" }).eq("user_id", tech.id).select();
    expect(r.data).toEqual([]);
  });
});

describe("workflow gates in the database", () => {
  it("blocks Completed without VIN and mileage", async () => {
    const { id } = await newJob(tech.db);
    const r = await tech.db.from("jobs").update({ status: "completed" }).eq("id", id);
    expect(r.error?.message).toMatch(/VIN is required/);
    expect(r.error?.message).toMatch(/Mileage is required/);
  });

  it("trailers do not need mileage", async () => {
    const { id } = await newJob(tech.db, { data: { unit: { unitType: "trailer", vin: "1JJV532D0KL123456" } } });
    const r = await tech.db.from("jobs").update({ status: "completed" }).eq("id", id);
    expect(r.error).toBeNull();
  });

  it("requires a signature when the job asks for one", async () => {
    const { id } = await newJob(tech.db, { data: { ...completeData, signature: { required: true } } });
    const r = await tech.db.from("jobs").update({ status: "completed" }).eq("id", id);
    expect(r.error?.message).toMatch(/signature/);
  });

  it("cannot skip from Open to Invoiced, needs invoice #, then locks for techs", async () => {
    const { id } = await newJob(tech.db, { data: completeData });
    const skip = await tech.db.from("jobs").update({ status: "invoiced", invoice_number: "1" }).eq("id", id);
    expect(skip.error?.message).toMatch(/Completed before/);
    expect((await tech.db.from("jobs").update({ status: "completed" }).eq("id", id)).error).toBeNull();
    const noNum = await tech.db.from("jobs").update({ status: "invoiced" }).eq("id", id);
    expect(noNum.error?.message).toMatch(/Invoice number/);
    const inv = await tech.db.from("jobs").update({ status: "invoiced", invoice_number: "1042" }).eq("id", id).select().single();
    expect(inv.data!.invoiced_at).not.toBeNull();
    const edit = await tech.db.from("jobs").update({ data: { ...completeData, notes: "x" } }).eq("id", id);
    expect(edit.error?.message).toMatch(/admin/);
    const reopen = await owner.db.from("jobs").update({ status: "completed" }).eq("id", id);
    expect(reopen.error).toBeNull();
  });

  it("increments version on every write (optimistic concurrency)", async () => {
    const { id, data } = await newJob(tech.db);
    expect(data!.version).toBe(1);
    const stale = await tech.db.from("jobs").update({ data: { notes: "a" } }).eq("id", id).eq("version", 1).select();
    expect(stale.data![0].version).toBe(2);
    const again = await tech.db.from("jobs").update({ data: { notes: "b" } }).eq("id", id).eq("version", 1).select();
    expect(again.data).toEqual([]); // stale base version: no row matched
  });
});

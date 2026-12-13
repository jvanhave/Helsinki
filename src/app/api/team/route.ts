// Team management. Runs on the server with the service-role key, so every request is
// checked here: the caller must be an active owner/admin of the shop they're changing.
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = () =>
  createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

type Role = "owner" | "admin" | "tech";
const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

async function caller(req: Request, shopId: string | null) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { err: fail(500, "Server is missing SUPABASE_SERVICE_ROLE_KEY") };
  if (!shopId || !/^[0-9a-f-]{36}$/.test(shopId)) return { err: fail(400, "Missing shop") };
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { err: fail(401, "Sign in first") };
  const db = service();
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u.user) return { err: fail(401, "Session expired. Sign in again.") };
  const { data: m } = await db.from("memberships").select("role, active").eq("shop_id", shopId).eq("user_id", u.user.id).maybeSingle();
  if (!m?.active || !["owner", "admin"].includes(m.role)) return { err: fail(403, "Only shop admins can manage the team") };
  return { db, me: u.user.id, myRole: m.role as Role };
}

async function listMembers(db: ReturnType<typeof service>, shopId: string) {
  const { data } = await db.from("memberships").select("user_id, role, display_name, active, created_at").eq("shop_id", shopId).order("created_at");
  const out = [];
  for (const m of data ?? []) {
    const { data: u } = await db.auth.admin.getUserById(m.user_id);
    out.push({ ...m, email: u.user?.email ?? "", last_sign_in_at: u.user?.last_sign_in_at ?? null });
  }
  return out;
}

export async function GET(req: Request) {
  const shopId = new URL(req.url).searchParams.get("shop");
  const c = await caller(req, shopId);
  if (c.err) return c.err;
  return NextResponse.json({ members: await listMembers(c.db, shopId!) });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { shop, email, name, role, password } = body as { shop: string; email: string; name: string; role: Role; password?: string };
  const c = await caller(req, shop);
  if (c.err) return c.err;
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return fail(400, "Enter a valid email");
  if (!["admin", "tech"].includes(role)) return fail(400, "Role must be admin or tech");
  if (role === "admin" && c.myRole !== "owner") return fail(403, "Only the owner can add admins");

  let userId: string | null = null;
  const { data: existing } = await c.db.rpc("user_id_by_email", { p_email: email });
  if (existing) userId = existing as string;
  else {
    if (!password || password.length < 8) return fail(400, "Set a temporary password of at least 8 characters");
    const { data, error } = await c.db.auth.admin.createUser({ email: email.trim(), password, email_confirm: true });
    if (error) return fail(400, error.message);
    userId = data.user.id;
  }
  const { error } = await c.db.from("memberships").upsert(
    { shop_id: shop, user_id: userId, role, display_name: (name ?? "").trim() || email.split("@")[0], active: true },
    { onConflict: "shop_id,user_id" },
  );
  if (error) return fail(400, error.message);
  return NextResponse.json({ members: await listMembers(c.db, shop), existed: !!existing });
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { shop, user_id, role, active, display_name, password } = body as {
    shop: string; user_id: string; role?: Role; active?: boolean; display_name?: string; password?: string;
  };
  const c = await caller(req, shop);
  if (c.err) return c.err;
  const { data: target } = await c.db.from("memberships").select("role, active").eq("shop_id", shop).eq("user_id", user_id).maybeSingle();
  if (!target) return fail(404, "Not a member of this shop");

  if (target.role === "owner" && c.myRole !== "owner") return fail(403, "Only the owner can change the owner");
  if (role === "owner" && c.myRole !== "owner") return fail(403, "Only the owner can make someone an owner");
  if (role === "admin" && c.myRole !== "owner") return fail(403, "Only the owner can make admins");
  if (user_id === c.me && (active === false || (role && role !== c.myRole))) return fail(400, "You can't disable or demote yourself");
  if (target.role === "owner" && (active === false || (role && role !== "owner"))) {
    const { count } = await c.db.from("memberships").select("*", { count: "exact", head: true }).eq("shop_id", shop).eq("role", "owner").eq("active", true);
    if ((count ?? 0) <= 1) return fail(400, "A shop needs at least one active owner");
  }

  const upd: Record<string, unknown> = {};
  if (role && ["owner", "admin", "tech"].includes(role)) upd.role = role;
  if (typeof active === "boolean") upd.active = active;
  if (typeof display_name === "string" && display_name.trim()) upd.display_name = display_name.trim();
  if (Object.keys(upd).length) {
    const { error } = await c.db.from("memberships").update(upd).eq("shop_id", shop).eq("user_id", user_id);
    if (error) return fail(400, error.message);
  }
  if (password) {
    // Resetting someone's password is only allowed for techs who belong to this shop alone,
    // so an admin of one shop can never take over an account used elsewhere.
    if (password.length < 8) return fail(400, "Password must be at least 8 characters");
    const { count } = await c.db.from("memberships").select("*", { count: "exact", head: true }).eq("user_id", user_id);
    if (target.role === "owner" || (count ?? 0) > 1) return fail(403, "This person can reset their own password from the sign-in screen");
    const { error } = await c.db.auth.admin.updateUserById(user_id, { password });
    if (error) return fail(400, error.message);
  }
  return NextResponse.json({ members: await listMembers(c.db, shop) });
}

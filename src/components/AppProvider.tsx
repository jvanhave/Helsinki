"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { sb } from "@/lib/supabase";
import { jobStore } from "@/lib/store";
import type { Customer, Membership, Role, ServicePreset, Shop, Vehicle } from "@/lib/types";

export const PRODUCT_NAME = "ShopSheet";

interface MembershipWithShop extends Membership {
  shops: Shop;
}

interface Ctx {
  ready: boolean;
  session: Session | null;
  memberships: MembershipWithShop[];
  /** member of a shop, but an admin disabled the login */
  accessDisabled: boolean;
  shop: Shop | null;
  role: Role | null;
  isAdmin: boolean;
  me: MembershipWithShop | null;
  presets: ServicePreset[];
  customers: Customer[];
  vehicles: Vehicle[];
  switchShop: (id: string) => void;
  reloadMemberships: () => Promise<void>;
  reloadShopData: () => Promise<void>;
  setShop: (s: Shop) => void;
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp outside AppProvider");
  return c;
};

const cacheGet = <T,>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const cacheSet = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore quota */
  }
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<MembershipWithShop[]>([]);
  const [shopId, setShopId] = useState<string | null>(null);
  const [presets, setPresets] = useState<ServicePreset[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);

  useEffect(() => {
    sb().auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setReady(true);
    });
    const { data: sub } = sb().auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (!s) {
        jobStore.close();
        setMemberships([]);
        setShopId(null);
        setReady(true);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const uidOf = session?.user.id;

  const reloadMemberships = useCallback(async () => {
    if (!uidOf) return;
    const key = `shopsheet:memberships:${uidOf}`;
    const cached = cacheGet<MembershipWithShop[]>(key, []);
    if (cached.length) {
      // Show the app from cache right away; the network check below can take seconds
      // (the client retries failed requests) and must never block opening a job at the truck.
      setMemberships(cached);
      setReady(true);
    }
    if (!navigator.onLine && cached.length) return;
    const { data, error } = await sb().from("memberships").select("*, shops(*)").eq("user_id", uidOf);
    if (!error && data) {
      setMemberships(data as MembershipWithShop[]);
      cacheSet(key, data);
    }
    setReady(true);
  }, [uidOf]);

  useEffect(() => {
    void reloadMemberships();
    const on = () => void reloadMemberships();
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, [reloadMemberships]);

  const active = useMemo(() => memberships.filter((m) => m.active), [memberships]);

  useEffect(() => {
    if (!active.length) return;
    const saved = localStorage.getItem("shopsheet:shop");
    const pick = active.find((m) => m.shop_id === (shopId ?? saved)) ?? active[0];
    if (pick.shop_id !== shopId) setShopId(pick.shop_id);
  }, [active, shopId]);

  const me = active.find((m) => m.shop_id === shopId) ?? null;
  const [shopOverride, setShopOverride] = useState<Shop | null>(null);
  const shop = shopOverride?.id === shopId ? shopOverride : me?.shops ?? null;

  const reloadShopData = useCallback(async () => {
    if (!shopId) return;
    const k = `shopsheet:shopdata:${shopId}`;
    const cached = cacheGet<{ presets: ServicePreset[]; customers: Customer[]; vehicles: Vehicle[] } | null>(k, null);
    if (cached) {
      setPresets(cached.presets);
      setCustomers(cached.customers);
      setVehicles(cached.vehicles);
    }
    if (!navigator.onLine) return; // offline: cached lists are all we have
    const [p, c, v] = await Promise.all([
      sb().from("service_presets").select("*").eq("shop_id", shopId).order("sort"),
      sb().from("customers").select("*").eq("shop_id", shopId).is("deleted_at", null).order("name"),
      sb().from("vehicles").select("*").eq("shop_id", shopId).is("deleted_at", null).order("unit_number"),
    ]);
    if (p.error || c.error || v.error) return; // offline: keep cache
    setPresets(p.data as ServicePreset[]);
    setCustomers(c.data as Customer[]);
    setVehicles(v.data as Vehicle[]);
    cacheSet(k, { presets: p.data, customers: c.data, vehicles: v.data });
  }, [shopId]);

  useEffect(() => {
    if (!shopId) return;
    localStorage.setItem("shopsheet:shop", shopId);
    void jobStore.open(shopId);
    void reloadShopData();
  }, [shopId, reloadShopData]);

  const value: Ctx = {
    ready,
    session,
    memberships: active,
    accessDisabled: memberships.length > 0 && active.length === 0,
    shop,
    role: me?.role ?? null,
    isAdmin: me?.role === "owner" || me?.role === "admin",
    me,
    presets,
    customers,
    vehicles,
    switchShop: setShopId,
    reloadMemberships,
    reloadShopData,
    setShop: (s) => setShopOverride(s),
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

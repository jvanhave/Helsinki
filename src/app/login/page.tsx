"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PRODUCT_NAME, useApp } from "@/components/AppProvider";
import { ThemePicker } from "@/components/ui";
import { sb, supabaseConfigured } from "@/lib/supabase";

type Mode = "signin" | "signup" | "reset";

export default function LoginPage() {
  const app = useApp();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (app.session) router.replace("/");
  }, [app.session, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setNote(null);
    const auth = sb().auth;
    try {
      if (mode === "signin") {
        const { error } = await auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === "signup") {
        const { data, error } = await auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
        if (error) throw error;
        if (!data.session) setNote("Check your email to confirm your address, then sign in.");
      } else {
        const { error } = await auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/reset` });
        if (error) throw error;
        setNote("If that email has an account, a reset link is on its way.");
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!supabaseConfigured()) return <div className="auth"><p>Supabase is not configured. See README.md.</p></div>;

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="brand">
          <span className="logo" aria-hidden>S</span>
          <div>
            <h1>{PRODUCT_NAME}</h1>
            <span className="muted small">Job sheets for small truck &amp; trailer shops</span>
          </div>
        </div>
        <h2>{mode === "signin" ? "Sign in" : mode === "signup" ? "Create your account" : "Reset password"}</h2>
        <label className="field">Email
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode !== "reset" && (
          <label className="field">Password
            <input type="password" required minLength={8} autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode === "signup" && <span className="hint">At least 8 characters</span>}
          </label>
        )}
        {err && <div className="banner bad" role="alert">{err}</div>}
        {note && <div className="banner ok" role="status">{note}</div>}
        <button className="btn primary block" disabled={busy}>
          {busy ? "Working…" : mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
        </button>
        <div className="row small">
          {mode !== "signin" && <button type="button" className="btn ghost sm" onClick={() => setMode("signin")}>Have an account? Sign in</button>}
          {mode === "signin" && <button type="button" className="btn ghost sm" onClick={() => setMode("signup")}>New shop? Create an account</button>}
          {mode === "signin" && <button type="button" className="btn ghost sm" onClick={() => setMode("reset")}>Forgot password</button>}
        </div>
        <p className="muted small">Techs: your shop admin creates your login from the Team page. You don&apos;t need to sign up.</p>
        <ThemePicker />
      </form>
    </div>
  );
}

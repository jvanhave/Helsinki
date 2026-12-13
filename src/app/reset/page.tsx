"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { sb } from "@/lib/supabase";

/** Landing page for password-reset emails: the link signs the user in, then they set a new password. */
export default function ResetPage() {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await sb().auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setErr(error.message);
    router.replace("/");
  };
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h1>Choose a new password</h1>
        <label className="field">New password
          <input type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && <div className="banner bad">{err}</div>}
        <button className="btn primary block" disabled={busy}>Save password</button>
      </form>
    </div>
  );
}

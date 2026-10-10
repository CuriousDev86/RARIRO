"use client";

import { APP_NAME } from "@rariro/domain";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const supabase = createClient();
    const { error: signError, data } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (signError || !data.user) {
      setPending(false);
      setError(signError?.message ?? "Could not sign in.");
      return;
    }
    const { data: profile } = await supabase
      .from("profiles")
      .select("account_role")
      .eq("id", data.user.id)
      .single();
    if (profile?.account_role !== "admin") {
      await supabase.auth.signOut();
      setPending(false);
      setError("This website is for office staff. Field staff log in on the phone app.");
      return;
    }
    window.location.href = "/trips";
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-md rounded-2xl border border-[#243041] bg-[#151c24] p-8">
        <p className="text-xs tracking-[0.2em] text-[#c44b3c]">{APP_NAME}</p>
        <h1 className="mt-3 text-2xl font-semibold">Office sign in</h1>
        <p className="mt-2 text-sm text-[#8b9aab]">
          This website is for office staff. Field staff use the phone app. There is no sign-up — an admin creates every
          account.
        </p>
        <form className="mt-8 space-y-4" onSubmit={onSubmit}>
          <label className="block text-sm">
            Email
            <input
              className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="block text-sm">
            Password
            <input
              className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
          <button
            className="w-full rounded-lg bg-[#c44b3c] py-2.5 font-medium text-white disabled:opacity-60"
            disabled={pending}
            type="submit"
          >
            {pending ? "Signing in…" : "Log in"}
          </button>
        </form>
      </div>
    </main>
  );
}

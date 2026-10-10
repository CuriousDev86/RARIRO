"use client";

import { createPerson } from "@/app/actions/people";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function CreatePersonForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setPending(true);
    setError(null);
    const fd = new FormData(form);
    const result = await createPerson({
      fullName: String(fd.get("fullName") ?? ""),
      email: String(fd.get("email") ?? ""),
      password: String(fd.get("password") ?? ""),
      accountRole: fd.get("accountRole") === "admin" ? "admin" : "field",
      hourlyRate: String(fd.get("hourlyRate") ?? ""),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    form.reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 grid gap-3 rounded-xl border border-[#243041] bg-[#151c24] p-5 md:grid-cols-2">
      <h2 className="md:col-span-2 font-medium">Create account</h2>
      <p className="md:col-span-2 text-sm text-[#8b9aab]">
        Field accounts log in on the phone. Admin accounts log in here. Give them a first password of at least 8
        characters.
      </p>
      <label className="text-sm">
        Full name
        <input name="fullName" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      <label className="text-sm">
        Email
        <input name="email" type="email" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      <label className="text-sm">
        First password
        <input name="password" type="password" required minLength={8} className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      <label className="text-sm">
        Account type
        <select name="accountRole" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
          <option value="field">Field user</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <label className="text-sm">
        Hourly rate (£) — field staff only
        <input name="hourlyRate" placeholder="18.00" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      {error ? <p className="md:col-span-2 text-sm text-[#c44b3c]">{error}</p> : null}
      <button
        type="submit"
        disabled={pending}
        className="md:col-span-2 rounded-lg bg-[#c44b3c] py-2.5 font-medium text-white disabled:opacity-60"
      >
        {pending ? "Creating…" : "Create account"}
      </button>
    </form>
  );
}

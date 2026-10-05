"use client";

import { acceptInvoice, returnInvoice, type InvoiceListItem } from "@/app/actions/invoices";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function InvoiceOps({ invoices }: { invoices: InvoiceListItem[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function onAccept(id: string) {
    setError(null);
    const result = await acceptInvoice(id);
    if (!result.ok) setError(result.error);
    else router.refresh();
  }

  async function onReturn(e: React.FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    const reason = String(new FormData(form).get("reason") ?? "");
    const result = await returnInvoice(id, reason);
    if (!result.ok) setError(result.error);
    else {
      form.reset();
      router.refresh();
    }
  }

  const inReview = invoices.filter((i) => i.status === "in_review");
  const others = invoices.filter((i) => i.status !== "in_review");

  return (
    <div className="mt-8 space-y-8">
      {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
      <section>
        <h2 className="font-medium">In review</h2>
        {inReview.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing waiting. Field users submit after they accept a trip.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {inReview.map((inv) => (
              <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24] p-5">
                <p className="text-xs uppercase tracking-wide text-[#c44b3c]">{inv.owner_role}</p>
                <p className="mt-1 font-medium">
                  {inv.owner_name} · {inv.trip_reference ?? "No reference"}
                </p>
                <p className="mt-1 text-sm text-[#8b9aab]">
                  {inv.route ?? "No route"}
                  {inv.counterpart_name ? ` · with ${inv.counterpart_name}` : ""}
                </p>
                <div className="mt-4 flex flex-wrap items-start gap-3">
                  <button
                    type="button"
                    className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
                    onClick={() => onAccept(inv.id)}
                  >
                    Accept
                  </button>
                  <form className="flex flex-wrap gap-2" onSubmit={(e) => onReturn(e, inv.id)}>
                    <input
                      name="reason"
                      required
                      placeholder="Return reason"
                      className="min-w-56 rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                    />
                    <button type="submit" className="rounded-lg border border-[#243041] px-3 py-2 text-sm">
                      Return
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {others.length > 0 ? (
        <section>
          <h2 className="font-medium">Returned / accepted</h2>
          <ul className="mt-4 space-y-3">
            {others.map((inv) => (
              <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24] p-5 text-sm">
                <p className="font-medium">
                  {inv.owner_name} · {inv.trip_reference ?? "No reference"} · {inv.status.replace("_", " ")}
                </p>
                {inv.return_reason ? <p className="mt-1 text-[#8b9aab]">{inv.return_reason}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

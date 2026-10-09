"use client";

import { formatJobDate } from "@rariro/domain";
import { acceptInvoice, returnInvoice, type InvoiceListItem } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { StatusPill } from "@/components/status-pill";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

function invoiceLabel(inv: InvoiceListItem) {
  return inv.title ?? `${formatJobDate(inv.job_date)} · ${inv.trip_reference ?? "No reference"}`;
}

function InvoiceBanner({
  inv,
  open,
  onToggle,
  summary,
  children,
}: {
  inv: InvoiceListItem;
  open: boolean;
  onToggle: () => void;
  summary?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={inv.status} kind="invoice" />
            {!inv.assignment_id ? <StatusPill status="custom" /> : null}
            <span className="text-xs uppercase tracking-wide text-[#8b9aab]">{inv.owner_role}</span>
          </div>
          <p className="mt-1 font-medium">{invoiceLabel(inv)}</p>
          {summary}
        </div>
        <button
          type="button"
          className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm"
          onClick={onToggle}
        >
          {open ? "Hide report" : "View report"}
        </button>
      </div>
      {open ? <div className="border-t border-[#243041] px-5 py-4">{children}</div> : null}
    </li>
  );
}

export function InvoiceOps({ invoices }: { invoices: InvoiceListItem[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<string[]>([]);

  function toggle(id: string) {
    setOpenIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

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
  const drafts = invoices.filter((i) => i.status === "draft");
  const others = invoices.filter((i) => i.status !== "in_review" && i.status !== "draft");

  return (
    <div className="mt-8 space-y-8">
      <button type="button" className="text-sm text-[#8b9aab] underline" onClick={() => router.refresh()}>
        Refresh list
      </button>
      {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
      <section>
        <h2 className="font-medium">In review</h2>
        {inReview.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing waiting for a decision. Reload this page after a field user submits.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {inReview.map((inv) => (
              <InvoiceBanner
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => toggle(inv.id)}
                summary={
                  <p className="mt-1 text-sm text-[#8b9aab]">
                    {inv.owner_name}
                    {inv.counterpart_name ? ` · with ${inv.counterpart_name}` : ""}
                  </p>
                }
              >
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} />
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
              </InvoiceBanner>
            ))}
          </ul>
        )}
      </section>
      {others.length > 0 ? (
        <section>
          <h2 className="font-medium">Returned / accepted</h2>
          <ul className="mt-4 space-y-3">
            {others.map((inv) => (
              <InvoiceBanner
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => toggle(inv.id)}
                summary={
                  <p className="mt-1 text-sm text-[#8b9aab]">
                    {inv.owner_name}
                    {inv.return_reason ? ` · ${inv.return_reason}` : ""}
                  </p>
                }
              >
                {inv.return_reason ? <p className="mb-3 text-sm text-[#f0a090]">{inv.return_reason}</p> : null}
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} />
              </InvoiceBanner>
            ))}
          </ul>
        </section>
      ) : null}
      {drafts.length > 0 ? (
        <section>
          <h2 className="font-medium">Drafts (not submitted)</h2>
          <ul className="mt-4 space-y-3">
            {drafts.map((inv) => (
              <InvoiceBanner
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => toggle(inv.id)}
                summary={<p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>}
              >
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} />
              </InvoiceBanner>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

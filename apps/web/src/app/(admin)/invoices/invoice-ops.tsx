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

function tripFolderKey(inv: InvoiceListItem) {
  return `${inv.trip_reference ?? "No reference"}::${inv.trip_leg ?? 0}`;
}

function groupByTrip(invoices: InvoiceListItem[]) {
  const map = new Map<string, InvoiceListItem[]>();
  for (const inv of invoices) {
    const key = tripFolderKey(inv);
    const list = map.get(key) ?? [];
    list.push(inv);
    map.set(key, list);
  }
  return [...map.entries()].map(([key, list]) => {
    const first = list[0];
    const label = [
      formatJobDate(first.job_date),
      first.trip_leg ? `Leg ${first.trip_leg}` : null,
      first.trip_reference ?? "No reference",
    ]
      .filter(Boolean)
      .join(" · ");
    return { key, label, invoices: list };
  });
}

function TripFolder({
  label,
  countLabel,
  children,
}: {
  label: string;
  countLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-[#c44b3c]">{countLabel}</p>
          <p className="mt-1 font-medium">{label}</p>
        </div>
        <button type="button" className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => setOpen((value) => !value)}>
          {open ? "Hide" : "Open"}
        </button>
      </div>
      {open ? <ul className="space-y-3 border-t border-[#243041] bg-[#0c1117] px-5 py-4">{children}</ul> : null}
    </li>
  );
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
            {inv.origin === "admin" ? <StatusPill status="admin_invoice" /> : !inv.assignment_id ? <StatusPill status="custom" /> : null}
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
  const accepted = invoices.filter((i) => i.status === "accepted");
  const returned = invoices.filter((i) => i.status === "returned");

  return (
    <div className="mt-8 space-y-8">
      <button type="button" className="text-sm text-[#8b9aab] underline" onClick={() => router.refresh()}>
        Refresh list
      </button>
      {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
      <section>
        <h2 className="font-medium">In review</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">Waiting for you. Open the report, then Accept or Return with a reason.</p>
        {inReview.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing waiting. Refresh after someone sends a report from the phone.</p>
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
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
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
      {returned.length > 0 ? (
        <section>
          <h2 className="font-medium">Returned</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Sent back. They update it on the phone and send it again.</p>
          <ul className="mt-4 space-y-3">
            {returned.map((inv) => (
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
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
              </InvoiceBanner>
            ))}
          </ul>
        </section>
      ) : null}
      {accepted.length > 0 ? (
        <section>
          <h2 className="font-medium">Accepted</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Ready to print. Grouped by trip. Open a trip, then go to PDFs to print.</p>
          <ul className="mt-4 space-y-3">
            {groupByTrip(accepted).map((group) => (
              <TripFolder
                key={group.key}
                label={group.label}
                countLabel={`${group.invoices.length} accepted`}
              >
                {group.invoices.map((inv) => (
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
                    <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
                  </InvoiceBanner>
                ))}
              </TripFolder>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function StaffDrafts({ invoices }: { invoices: InvoiceListItem[] }) {
  const drafts = invoices.filter((i) => i.status === "draft");
  const [openIds, setOpenIds] = useState<string[]>([]);

  if (drafts.length === 0) return null;

  return (
    <section className="mt-10">
      <h2 className="font-medium">Drafts (not sent)</h2>
      <p className="mt-2 text-sm text-[#8b9aab]">Still on the phone. Grouped by trip.</p>
      <ul className="mt-4 space-y-3">
        {groupByTrip(drafts).map((group) => (
          <TripFolder key={group.key} label={group.label} countLabel={`${group.invoices.length} drafts`}>
            {group.invoices.map((inv) => (
              <InvoiceBanner
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => setOpenIds((ids) => (ids.includes(inv.id) ? ids.filter((id) => id !== inv.id) : [...ids, inv.id]))}
                summary={<p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>}
              >
                <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
              </InvoiceBanner>
            ))}
          </TripFolder>
        ))}
      </ul>
    </section>
  );
}

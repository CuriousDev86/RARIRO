"use client";

import { formatJobDate } from "@rariro/domain";
import { markInvoiceExported, type InvoiceListItem } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { StatusPill } from "@/components/status-pill";
import { useRouter } from "next/navigation";
import { useState } from "react";

function label(inv: InvoiceListItem) {
  return inv.title ?? `${formatJobDate(inv.job_date)} · ${inv.trip_reference ?? "No reference"}`;
}

export function ExportOps({
  ready,
  exported,
}: {
  ready: InvoiceListItem[];
  exported: InvoiceListItem[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  function toggle(id: string) {
    setOpenIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function onExport(id: string) {
    setError(null);
    setBusyId(id);
    const result = await markInvoiceExported(id);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(`/exports/print/${id}`, "_blank", "noopener,noreferrer");
    router.refresh();
  }

  return (
    <div className="mt-8 space-y-8">
      {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
      <section>
        <h2 className="font-medium">Ready to export</h2>
        {ready.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Accept a report on Invoices first. It will land here.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {ready.map((inv) => {
              const open = openIds.includes(inv.id);
              return (
                <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24]">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status={inv.status} kind="invoice" />
                        <span className="text-xs uppercase tracking-wide text-[#8b9aab]">{inv.owner_role}</span>
                      </div>
                      <p className="mt-1 font-medium">{label(inv)}</p>
                      <p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => toggle(inv.id)}>
                        {open ? "Hide report" : "View report"}
                      </button>
                      <button
                        type="button"
                        className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
                        disabled={busyId === inv.id}
                        onClick={() => void onExport(inv.id)}
                      >
                        {busyId === inv.id ? "Exporting…" : "Export PDF"}
                      </button>
                    </div>
                  </div>
                  {open ? (
                    <div className="border-t border-[#243041] px-5 py-4">
                      <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {exported.length > 0 ? (
        <section>
          <h2 className="font-medium">Exported</h2>
          <ul className="mt-4 space-y-3">
            {exported.map((inv) => {
              const open = openIds.includes(inv.id);
              return (
                <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24]">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <StatusPill status={inv.status} kind="invoice" />
                      <p className="mt-1 font-medium">{label(inv)}</p>
                      <p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => toggle(inv.id)}>
                        {open ? "Hide report" : "View report"}
                      </button>
                      <a className="rounded-lg border border-[#243041] px-3 py-2 text-sm" href={`/exports/print/${inv.id}`} target="_blank" rel="noreferrer">
                        Open PDF
                      </a>
                    </div>
                  </div>
                  {open ? (
                    <div className="border-t border-[#243041] px-5 py-4">
                      <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

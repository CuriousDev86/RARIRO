"use client";

import { formatJobDate } from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { DeleteAdminInvoiceButton } from "../invoices/delete-admin-invoice-button";
import { InvoiceBody } from "@/components/invoice-body";
import { StatusPill } from "@/components/status-pill";
import { useState, type ReactNode } from "react";

function label(inv: InvoiceListItem) {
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
    const folderLabel = [
      formatJobDate(first.job_date),
      first.trip_leg ? `Leg ${first.trip_leg}` : null,
      first.trip_reference ?? "No reference",
    ]
      .filter(Boolean)
      .join(" · ");
    return { key, label: folderLabel, invoices: list };
  });
}

function TripFolder({
  label: folderLabel,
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
          <p className="mt-1 font-medium">{folderLabel}</p>
        </div>
        <button type="button" className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => setOpen((value) => !value)}>
          {open ? "Hide" : "Open"}
        </button>
      </div>
      {open ? <ul className="space-y-3 border-t border-[#243041] bg-[#0c1117] px-5 py-4">{children}</ul> : null}
    </li>
  );
}

export function ExportOps({
  ready,
  forceReady,
  exported,
}: {
  ready: InvoiceListItem[];
  forceReady: InvoiceListItem[];
  exported: InvoiceListItem[];
}) {
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [showExported, setShowExported] = useState(false);

  function toggle(id: string) {
    setOpenIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  return (
    <div className="mt-8 space-y-8">
      <section>
        <h2 className="font-medium">Accepted reports</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">Print each person’s report. It stays here until you print or save.</p>
        {ready.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing to print yet. Accept a report on Invoices first.</p>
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
                      <a className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white" href={`/exports/print/${inv.id}`}>
                        Print PDF
                      </a>
                    </div>
                  </div>
                  {open ? (
                    <div className="border-t border-[#243041] px-5 py-4">
                      <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section>
        <h2 className="font-medium">Admin reports</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">Office-filed reports. Print here — they skip phone review.</p>
        {forceReady.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">None waiting. Create one under Admin reports on Invoices.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {forceReady.map((inv) => {
              const open = openIds.includes(inv.id);
              return (
                <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24]">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status="admin_invoice" />
                        <span className="text-xs uppercase tracking-wide text-[#8b9aab]">{inv.owner_role}</span>
                      </div>
                      <p className="mt-1 font-medium">{label(inv)}</p>
                      <p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => toggle(inv.id)}>
                        {open ? "Hide report" : "View report"}
                      </button>
                      <a className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white" href={`/exports/print/${inv.id}`}>
                        Print PDF
                      </a>
                      <DeleteAdminInvoiceButton invoiceId={inv.id} />
                    </div>
                  </div>
                  {open ? (
                    <div className="border-t border-[#243041] px-5 py-4">
                      <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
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
          <h2 className="font-medium">Already printed</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Grouped by trip. Hidden so this page stays on what still needs printing.</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={() => setShowExported((value) => !value)}
          >
            {showExported ? "Hide printed" : `Show printed (${exported.length})`}
          </button>
          {showExported ? (
            <ul className="mt-4 space-y-3">
              {groupByTrip(exported).map((group) => (
                <TripFolder
                  key={group.key}
                  label={group.label}
                  countLabel={`${group.invoices.length} exported`}
                >
                  {group.invoices.map((inv) => {
                    const open = openIds.includes(inv.id);
                    return (
                      <li key={inv.id} className="rounded-xl border border-[#243041] bg-[#151c24]">
                        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                          <div>
                            <StatusPill status={inv.status} kind="invoice" />
                            {inv.origin === "admin" ? <StatusPill status="admin_invoice" /> : null}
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
                            {inv.origin === "admin" ? <DeleteAdminInvoiceButton invoiceId={inv.id} /> : null}
                          </div>
                        </div>
                        {open ? (
                          <div className="border-t border-[#243041] px-5 py-4">
                            <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </TripFolder>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

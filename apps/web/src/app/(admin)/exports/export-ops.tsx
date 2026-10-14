"use client";

import { formatJobDate } from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { DeleteAdminInvoiceButton } from "../invoices/delete-admin-invoice-button";
import { InvoiceBody } from "@/components/invoice-body";
import { ShiftInvoiceFolders } from "@/components/shift-invoice-folders";
import { StatusPill } from "@/components/status-pill";
import { useState } from "react";

function label(inv: InvoiceListItem) {
  return inv.title ?? `${formatJobDate(inv.job_date)} · ${inv.trip_reference ?? "No reference"}`;
}

function ExportCard({
  inv,
  open,
  onToggle,
  printLabel,
  printTargetBlank,
}: {
  inv: InvoiceListItem;
  open: boolean;
  onToggle: () => void;
  printLabel: string;
  printTargetBlank?: boolean;
}) {
  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={inv.status} kind="invoice" />
            {inv.status === "accepted" && inv.shift_id && inv.shift_invoice_ready === false ? (
              <StatusPill status="waiting_shift" />
            ) : null}
            {inv.origin === "admin" ? <StatusPill status="admin_invoice" /> : null}
            <span className="text-xs uppercase tracking-wide text-[#8b9aab]">{inv.owner_role}</span>
          </div>
          <p className="mt-1 font-medium">{label(inv)}</p>
          <p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={onToggle}>
            {open ? "Hide report" : "View report"}
          </button>
          <a
            className={
              printTargetBlank
                ? "rounded-lg border border-[#243041] px-3 py-2 text-sm"
                : "rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
            }
            href={`/exports/print/${inv.id}`}
            target={printTargetBlank ? "_blank" : undefined}
            rel={printTargetBlank ? "noreferrer" : undefined}
          >
            {printLabel}
          </a>
          {inv.origin === "admin" ? <DeleteAdminInvoiceButton invoiceId={inv.id} /> : null}
        </div>
      </div>
      {open ? (
        <div className="border-t border-[#243041] px-5 py-4">
          <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} includeHomeBase={inv.include_home_base !== false} firstMovement={inv.first_movement !== false} paidUntilOccurredAt={inv.paid_until_occurred_at} />
        </div>
      ) : null}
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
        <p className="mt-2 text-sm text-[#8b9aab]">
          Grouped by shift. Shift invoice is the pair in one car. Open the folder for individual Print PDFs per seat and leg.
        </p>
        {ready.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing to print yet. Accept a report on Invoices first.</p>
        ) : (
          <ShiftInvoiceFolders
            invoices={ready}
            countNoun="to print"
            renderInvoice={(inv) => (
              <ExportCard
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => toggle(inv.id)}
                printLabel="Print PDF"
              />
            )}
          />
        )}
      </section>
      <section>
        <h2 className="font-medium">Admin reports</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">Admin-filed reports. Print here — they skip phone review.</p>
        {forceReady.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">None waiting. Create one under Admin reports on Invoices.</p>
        ) : (
          <ShiftInvoiceFolders
            invoices={forceReady}
            countNoun="admin"
            renderInvoice={(inv) => (
              <ExportCard
                key={inv.id}
                inv={inv}
                open={openIds.includes(inv.id)}
                onToggle={() => toggle(inv.id)}
                printLabel="Print PDF"
              />
            )}
          />
        )}
      </section>
      {exported.length > 0 ? (
        <section>
          <h2 className="font-medium">Already printed</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Grouped by shift. Hidden so this page stays on what still needs printing.</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={() => setShowExported((value) => !value)}
          >
            {showExported ? "Hide printed" : `Show printed (${exported.length})`}
          </button>
          {showExported ? (
            <ShiftInvoiceFolders
              invoices={exported}
              countNoun="exported"
              renderInvoice={(inv) => (
                <ExportCard
                  key={inv.id}
                  inv={inv}
                  open={openIds.includes(inv.id)}
                  onToggle={() => toggle(inv.id)}
                  printLabel="Open PDF"
                  printTargetBlank
                />
              )}
            />
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

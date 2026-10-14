"use client";

import { markInvoiceExported, markInvoicesExported, markShiftCrewExported } from "@/app/actions/invoices";
import { printInvoicePdf } from "@/lib/save-invoice-pdf";
import { useState } from "react";

export function PrintActions({
  invoiceId,
  invoiceIds,
  shiftId,
  crewKey,
  ready = true,
  waitingNote,
  blocks = [],
  fileTitle,
}: {
  invoiceId?: string;
  /** Joint car report: both seats are marked exported together. */
  invoiceIds?: string[];
  shiftId?: string;
  /** Shift invoice: the crew whose legs are on it. */
  crewKey?: string;
  ready?: boolean;
  waitingNote?: string;
  /** Why it cannot print yet. Shown here on screen only — never printed. */
  blocks?: { message: string; needsAdmin: boolean }[];
  fileTitle?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shift = Boolean(shiftId && crewKey);

  return (
    <div className="print:hidden mb-6">
      <p className="mb-3 text-sm text-[#8b9aab]">
        {!ready
          ? (waitingNote ?? "This is a preview. Accept the reports on Invoices first.")
          : "Opens Print. Choose Save as PDF — the file name is the invoice title. That marks the report exported. Use Safari or Chrome, not the Cursor preview."}
      </p>
      {blocks.length ? (
        <ul className="mb-3 space-y-1 text-sm">
          {blocks.map((b) => (
            <li key={b.message} className={b.needsAdmin ? "text-[#c44b3c]" : "text-[#8b9aab]"}>
              {b.message}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="mb-3 text-sm text-[#c44b3c]">{error}</p> : null}
      <div className="flex gap-3">
        <button
          type="button"
          className="rounded-lg bg-[#c44b3c] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          disabled={busy || !ready}
          onClick={() => {
            void (async () => {
              setError(null);
              setBusy(true);
              const title = fileTitle?.trim() || "invoice";
              try {
                const result = shift
                  ? await markShiftCrewExported(shiftId as string, crewKey as string)
                  : invoiceIds?.length
                    ? await markInvoicesExported(invoiceIds)
                    : await markInvoiceExported(invoiceId as string);
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                printInvoicePdf(title);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not save the PDF.");
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          {busy ? "Preparing…" : "Print / save PDF"}
        </button>
        <a href="/exports" className="rounded-lg border border-[#243041] px-3 py-2 text-sm">
          Back to PDFs
        </a>
      </div>
    </div>
  );
}

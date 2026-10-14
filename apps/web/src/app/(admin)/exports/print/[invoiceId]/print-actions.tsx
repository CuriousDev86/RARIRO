"use client";

import { markInvoiceExported, markShiftCarExported } from "@/app/actions/invoices";
import { printInvoicePdf } from "@/lib/save-invoice-pdf";
import { useState } from "react";

export function PrintActions({
  invoiceId,
  shiftId,
  carPosition,
  ready = true,
  fileTitle,
}: {
  invoiceId?: string;
  shiftId?: string;
  carPosition?: string | null;
  ready?: boolean;
  fileTitle?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shift = Boolean(shiftId && carPosition);

  return (
    <div className="print:hidden mb-6">
      <p className="mb-3 text-sm text-[#8b9aab]">
        {shift && !ready
          ? "This is a preview. Accept remaining legs, or retract someone from later legs if they dropped out, then print the shift invoice."
          : "Opens Print. Choose Save as PDF — the file name is the invoice title. That marks the report exported. Use Safari or Chrome, not the Cursor preview."}
      </p>
      {error ? <p className="mb-3 text-sm text-[#c44b3c]">{error}</p> : null}
      <div className="flex gap-3">
        <button
          type="button"
          className="rounded-lg bg-[#c44b3c] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          disabled={busy || (shift && !ready)}
          onClick={() => {
            void (async () => {
              setError(null);
              setBusy(true);
              const title = fileTitle?.trim() || "invoice";
              try {
                const result = shift
                  ? await markShiftCarExported(shiftId as string, carPosition as string)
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

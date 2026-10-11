"use client";

import { markInvoiceExported, markShiftPersonExported } from "@/app/actions/invoices";
import { useState } from "react";

export function PrintActions({
  invoiceId,
  shiftId,
  ownerId,
  ready = true,
}: {
  invoiceId?: string;
  shiftId?: string;
  ownerId?: string;
  ready?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shift = Boolean(shiftId && ownerId);

  return (
    <div className="print:hidden mb-6">
      <p className="mb-3 text-sm text-[#8b9aab]">
        {shift && !ready
          ? "This is a preview. Accept remaining legs, or retract this person from later legs if they dropped out, then print the shift invoice."
          : shift
            ? "Print or save from the browser dialog. That marks every accepted report on this shift as exported."
            : "Print or save from the browser dialog. That marks the report exported. Back to PDFs leaves it unexported."}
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
              const result = shift
                ? await markShiftPersonExported(shiftId as string, ownerId as string)
                : await markInvoiceExported(invoiceId as string);
              setBusy(false);
              if (!result.ok) {
                setError(result.error);
                return;
              }
              window.print();
            })();
          }}
        >
          {busy ? "Exporting…" : "Print / save PDF"}
        </button>
        <a href="/exports" className="rounded-lg border border-[#243041] px-4 py-2 text-sm">
          Back to PDFs
        </a>
      </div>
    </div>
  );
}

"use client";

import { printInvoicePdf } from "@/lib/save-invoice-pdf";

export function RecordsActions({ fileTitle, count }: { fileTitle: string; count: number }) {
  return (
    <div className="print:hidden mb-6">
      <p className="mb-3 text-sm text-[#8b9aab]">
        {count === 0
          ? "This person has no reports on file."
          : `All ${count} report${count === 1 ? "" : "s"} below, one per page. Choose Save as PDF and keep the file for your records. Printing here does not mark anything as exported. Use Safari or Chrome, not the Cursor preview.`}
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          className="rounded-lg bg-[#c44b3c] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          disabled={count === 0}
          onClick={() => printInvoicePdf(fileTitle)}
        >
          Save all as PDF
        </button>
        <a href="/people" className="rounded-lg border border-[#243041] px-3 py-2 text-sm">
          Back to People
        </a>
      </div>
    </div>
  );
}

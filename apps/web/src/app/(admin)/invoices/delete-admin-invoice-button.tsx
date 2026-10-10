"use client";

import { deleteAdminInvoice } from "@/app/actions/invoices";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function DeleteAdminInvoiceButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onConfirm() {
    setBusy(true);
    setError(null);
    const result = await deleteAdminInvoice(invoiceId);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setConfirming(false);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        className="rounded-lg border border-[#243041] px-3 py-2 text-sm text-[#f0a090]"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        Delete
      </button>
      {confirming ? (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 p-4">
          <div className="max-w-md rounded-xl border border-[#243041] bg-[#151c24] p-5">
            <h2 className="font-medium">Delete this office-filed report?</h2>
            <p className="mt-3 text-sm text-[#8b9aab]">This cannot be undone. Reports the field team sent are not deleted.</p>
            {error ? <p className="mt-3 text-sm text-[#c44b3c]">{error}</p> : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
                disabled={busy}
                onClick={() => void onConfirm()}
              >
                {busy ? "Deleting…" : "Delete invoice"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

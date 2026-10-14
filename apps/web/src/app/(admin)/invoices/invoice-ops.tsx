"use client";

import type { CarLegUnit } from "@rariro/domain";
import { acceptInvoices, returnInvoices, type InvoiceListItem } from "@/app/actions/invoices";
import { CarLegCard, seatStateLine } from "@/components/car-leg-card";
import { ShiftInvoiceFolders } from "@/components/shift-invoice-folders";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Unit = CarLegUnit<InvoiceListItem>;

function useOpenKeys() {
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  return {
    isOpen: (key: string) => openKeys.includes(key),
    toggle: (key: string) => setOpenKeys((keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key])),
  };
}

export function InvoiceOps({ invoices }: { invoices: InvoiceListItem[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const open = useOpenKeys();

  async function onAccept(unit: Unit) {
    setError(null);
    const result = await acceptInvoices(unit.invoices.map((i) => i.id));
    if (!result.ok) setError(result.error);
    else router.refresh();
  }

  async function onReturn(e: React.FormEvent<HTMLFormElement>, unit: Unit) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    const reason = String(new FormData(form).get("reason") ?? "");
    const result = await returnInvoices(
      unit.invoices.map((i) => i.id),
      reason,
    );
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
        <p className="mt-2 text-sm text-[#8b9aab]">
          Waiting for you. One card per car per leg — the driver and passenger together. Accept or Return applies to
          both. A seat that filed separately has its own card.
        </p>
        {inReview.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing waiting. Refresh after a car sends its reports from the phone.</p>
        ) : (
          <ShiftInvoiceFolders
            invoices={inReview}
            countNoun="in review"
            renderUnit={(unit) => (
              <CarLegCard
                key={unit.key}
                unit={unit}
                open={open.isOpen(unit.key)}
                onToggle={() => open.toggle(unit.key)}
              >
                <div className="mt-4 flex flex-wrap items-start gap-3">
                  <button
                    type="button"
                    className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
                    onClick={() => onAccept(unit)}
                  >
                    {unit.invoices.length > 1 ? "Accept both" : "Accept"}
                  </button>
                  <form className="flex flex-wrap gap-2" onSubmit={(e) => onReturn(e, unit)}>
                    <input
                      name="reason"
                      required
                      placeholder="Return reason"
                      className="min-w-56 rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                    />
                    <button type="submit" className="rounded-lg border border-[#243041] px-3 py-2 text-sm">
                      {unit.invoices.length > 1 ? "Return both" : "Return"}
                    </button>
                  </form>
                </div>
              </CarLegCard>
            )}
          />
        )}
      </section>
      {returned.length > 0 ? (
        <section>
          <h2 className="font-medium">Returned</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">
            Sent back. They fix it on the phone and both press Ready again.
          </p>
          <ShiftInvoiceFolders
            invoices={returned}
            countNoun="returned"
            renderUnit={(unit) => (
              <CarLegCard
                key={unit.key}
                unit={unit}
                open={open.isOpen(unit.key)}
                onToggle={() => open.toggle(unit.key)}
                summary={
                  unit.invoices[0]?.return_reason ? (
                    <p className="mt-1 text-sm text-[#f0a090]">{unit.invoices[0].return_reason}</p>
                  ) : null
                }
              />
            )}
          />
        </section>
      ) : null}
      {accepted.length > 0 ? (
        <section>
          <h2 className="font-medium">Accepted</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">
            Accepted legs wait here until the car is done on the shift. If someone dropped out, Unassign them on later
            legs on Trips, then Shift invoice unlocks.
          </p>
          <ShiftInvoiceFolders
            invoices={accepted}
            countNoun="accepted"
            renderUnit={(unit) => (
              <CarLegCard
                key={unit.key}
                unit={unit}
                open={open.isOpen(unit.key)}
                onToggle={() => open.toggle(unit.key)}
              />
            )}
          />
        </section>
      ) : null}
    </div>
  );
}

export function StaffDrafts({ invoices }: { invoices: InvoiceListItem[] }) {
  const drafts = invoices.filter((i) => i.status === "draft");
  const open = useOpenKeys();

  if (drafts.length === 0) return null;

  return (
    <section className="mt-10">
      <h2 className="font-medium">Drafts (not sent)</h2>
      <p className="mt-2 text-sm text-[#8b9aab]">Still on the phone. A car sends once both seats press Ready.</p>
      <ShiftInvoiceFolders
        invoices={drafts}
        countNoun="drafts"
        renderUnit={(unit) => (
          <CarLegCard
            key={unit.key}
            unit={unit}
            open={open.isOpen(unit.key)}
            onToggle={() => open.toggle(unit.key)}
            summary={<p className="mt-1 text-sm text-[#8b9aab]">{seatStateLine(unit)}</p>}
          />
        )}
      />
    </section>
  );
}

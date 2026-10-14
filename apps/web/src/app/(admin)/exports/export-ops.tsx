"use client";

import type { CarLegUnit } from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { DeleteAdminInvoiceButton } from "../invoices/delete-admin-invoice-button";
import { CarLegCard, printHref } from "@/components/car-leg-card";
import { ShiftInvoiceFolders } from "@/components/shift-invoice-folders";
import { useState } from "react";

function ExportCard({
  unit,
  open,
  onToggle,
  printLabel,
  printTargetBlank,
}: {
  unit: CarLegUnit<InvoiceListItem>;
  open: boolean;
  onToggle: () => void;
  printLabel: string;
  printTargetBlank?: boolean;
}) {
  const first = unit.invoices[0];
  return (
    <CarLegCard
      unit={unit}
      open={open}
      onToggle={onToggle}
      actions={
        <>
          <a
            className={
              printTargetBlank
                ? "rounded-lg border border-[#243041] px-3 py-2 text-sm"
                : "rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
            }
            href={printHref(unit)}
            target={printTargetBlank ? "_blank" : undefined}
            rel={printTargetBlank ? "noreferrer" : undefined}
          >
            {printLabel}
          </a>
          {first?.origin === "admin" ? <DeleteAdminInvoiceButton invoiceId={first.id} /> : null}
        </>
      }
    />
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
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const [showExported, setShowExported] = useState(false);

  function toggle(key: string) {
    setOpenKeys((keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]));
  }

  function card(unit: CarLegUnit<InvoiceListItem>, printLabel: string, printTargetBlank?: boolean) {
    return (
      <ExportCard
        key={unit.key}
        unit={unit}
        open={openKeys.includes(unit.key)}
        onToggle={() => toggle(unit.key)}
        printLabel={printLabel}
        printTargetBlank={printTargetBlank}
      />
    );
  }

  return (
    <div className="mt-8 space-y-8">
      <section>
        <h2 className="font-medium">Accepted reports</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">
          Grouped by shift. Shift invoice is one car across its legs. Open the folder for a joint Print PDF per car and
          leg. A seat that filed separately prints on its own.
        </p>
        {ready.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">Nothing to print yet. Accept a report on Invoices first.</p>
        ) : (
          <ShiftInvoiceFolders invoices={ready} countNoun="to print" renderUnit={(unit) => card(unit, "Print PDF")} />
        )}
      </section>
      <section>
        <h2 className="font-medium">Admin reports</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">Admin-filed reports. Print here — they skip phone review.</p>
        {forceReady.length === 0 ? (
          <p className="mt-2 text-sm text-[#8b9aab]">None waiting. Create one under Admin reports on Invoices.</p>
        ) : (
          <ShiftInvoiceFolders invoices={forceReady} countNoun="admin" renderUnit={(unit) => card(unit, "Print PDF")} />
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
              renderUnit={(unit) => card(unit, "Open PDF", true)}
            />
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

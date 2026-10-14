"use client";

import {
  carSeatLabel,
  formatJobDate,
  groupCarLegs,
  groupInvoicesByShift,
  reportHours,
  reportMiles,
  shiftCarBlockNeedsAdmin,
  uniqueCarPositions,
  type CarLegUnit,
} from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { invoiceTiming } from "@/lib/invoice-duty";
import { useState, type ReactNode } from "react";

function slice(inv: InvoiceListItem) {
  const timing = invoiceTiming(inv);
  return {
    ...inv,
    shiftId: inv.shift_id ?? null,
    tripLeg: inv.trip_leg,
    jobDate: inv.job_date,
    tripReference: inv.trip_reference,
    ownerKey: inv.owner_id ?? inv.owner_name,
    ownerName: inv.owner_name,
    hours: reportHours(timing),
    miles: reportMiles(timing),
    shiftCardLabel: inv.shift_label,
    shiftInvoiceReady: inv.shift_invoice_ready,
  };
}

function Folder({
  kicker,
  label,
  detail,
  extra,
  warnings,
  children,
}: {
  kicker: string;
  label: string;
  detail?: string;
  extra?: ReactNode;
  warnings?: string[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-[#c44b3c]">{kicker}</p>
          <p className="mt-1 font-medium">{label}</p>
          {detail ? <p className="mt-1 text-sm text-[#8b9aab]">{detail}</p> : null}
          {warnings?.length ? (
            <ul className="mt-2 space-y-1 text-sm text-[#c44b3c]">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {extra}
          <button type="button" className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => setOpen((value) => !value)}>
            {open ? "Hide" : "Open"}
          </button>
        </div>
      </div>
      {open ? <ul className="space-y-3 border-t border-[#243041] bg-[#0c1117] px-5 py-4">{children}</ul> : null}
    </li>
  );
}

export function ShiftInvoiceFolders({
  invoices,
  countNoun,
  renderUnit,
}: {
  invoices: InvoiceListItem[];
  countNoun: string;
  /** One card per car per leg; separately filed, custom and admin reports come on their own. */
  renderUnit: (unit: CarLegUnit<InvoiceListItem>) => ReactNode;
}) {
  const grouped = groupInvoicesByShift(invoices.map(slice));
  return (
    <ul className="mt-4 space-y-3">
      {grouped.map((shift) => {
        const multiLeg = shift.legs.length >= 2 && !shift.shiftId.startsWith("solo:");
        const cars = multiLeg ? uniqueCarPositions(shift.invoices) : [];
        const blocksByCar = shift.invoices[0]?.shift_car_blocks ?? {};
        const warnings = cars.flatMap((car) =>
          (blocksByCar[car] ?? [])
            .filter(shiftCarBlockNeedsAdmin)
            .map((b) => `${carSeatLabel(car)} car · ${b.message} — the shift invoice can’t be generated`),
        );
        const unitCount = shift.legs.reduce((n, leg) => n + groupCarLegs(leg.invoices).length, 0);
        return (
          <Folder
            key={shift.shiftId}
            kicker={`${unitCount} ${countNoun}`}
            label={shift.label}
            detail={shift.totalsLabel || undefined}
            warnings={warnings}
            extra={
              cars.length === 0 ? null : (
                <div className="flex flex-wrap gap-2">
                  {cars.map((car) => {
                    const onCar = shift.invoices.filter((inv) => inv.car_position === car);
                    const owners = [...new Set(onCar.map((inv) => inv.ownerKey))];
                    const ready =
                      (blocksByCar[car] ?? []).length === 0 &&
                      owners.every((id) => onCar.some((inv) => inv.ownerKey === id && inv.shiftInvoiceReady));
                    return (
                      <a
                        key={car}
                        className={
                          ready
                            ? "rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
                            : "rounded-lg border border-[#243041] px-3 py-2 text-sm"
                        }
                        href={`/exports/shift/${shift.shiftId}/${car}`}
                      >
                        {ready ? "Shift invoice" : "Waiting for remaining legs"} — {carSeatLabel(car)}
                      </a>
                    );
                  })}
                </div>
              )
            }
          >
            {shift.legs.length === 1
              ? groupCarLegs(shift.invoices).map((unit) => renderUnit(unit))
              : shift.legs.map((leg) => {
                  const units = groupCarLegs(leg.invoices);
                  return (
                    <Folder
                      key={`${shift.shiftId}-${leg.leg}`}
                      kicker={formatJobDate(leg.invoices[0]?.jobDate)}
                      label={leg.label}
                      detail={`${units.length} on this leg`}
                    >
                      {units.map((unit) => renderUnit(unit))}
                    </Folder>
                  );
                })}
          </Folder>
        );
      })}
    </ul>
  );
}

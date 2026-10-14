"use client";

import {
  carSeatLabel,
  formatJobDate,
  groupInvoicesByShift,
  hoursFromEvents,
  milesFromEvents,
  pickVisibleTransitEvents,
  uniqueCarPositions,
} from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { useState, type ReactNode } from "react";

function slice(inv: InvoiceListItem) {
  return {
    ...inv,
    shiftId: inv.shift_id ?? null,
    tripLeg: inv.trip_leg,
    jobDate: inv.job_date,
    tripReference: inv.trip_reference,
    ownerKey: inv.owner_id ?? inv.owner_name,
    ownerName: inv.owner_name,
    hours: hoursFromEvents(
      pickVisibleTransitEvents(inv.events, inv.include_home_base !== false, {
        firstMovement: inv.first_movement !== false,
      }).map((e) => ({ occurredAt: e.occurred_at })),
      inv.include_home_base === false ? inv.paid_until_occurred_at : null,
    ),
    miles: milesFromEvents(
      pickVisibleTransitEvents(inv.events, inv.include_home_base !== false, {
        firstMovement: inv.first_movement !== false,
      }).map((e) => ({ odometer: e.odometer })),
    ),
    shiftCardLabel: inv.shift_label,
    shiftInvoiceReady: inv.shift_invoice_ready,
  };
}

function Folder({
  kicker,
  label,
  detail,
  extra,
  children,
}: {
  kicker: string;
  label: string;
  detail?: string;
  extra?: ReactNode;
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
  renderInvoice,
}: {
  invoices: InvoiceListItem[];
  countNoun: string;
  renderInvoice: (inv: InvoiceListItem) => ReactNode;
}) {
  const grouped = groupInvoicesByShift(invoices.map(slice));
  return (
    <ul className="mt-4 space-y-3">
      {grouped.map((shift) => (
        <Folder
          key={shift.shiftId}
          kicker={`${shift.invoices.length} ${countNoun}`}
          label={shift.label}
          detail={shift.totalsLabel || undefined}
          extra={
            shift.legs.length < 2 || shift.shiftId.startsWith("solo:") ? null : (
              <div className="flex flex-wrap gap-2">
                {uniqueCarPositions(shift.invoices).map((car) => {
                  const onCar = shift.invoices.filter((inv) => inv.car_position === car);
                  const owners = [...new Set(onCar.map((inv) => inv.ownerKey))];
                  const ready = owners.every((id) => onCar.some((inv) => inv.ownerKey === id && inv.shiftInvoiceReady));
                  return ready ? (
                    <a
                      key={car}
                      className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white"
                      href={`/exports/shift/${shift.shiftId}/${car}`}
                    >
                      Shift invoice — {carSeatLabel(car)}
                    </a>
                  ) : (
                    <a
                      key={car}
                      className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
                      href={`/exports/shift/${shift.shiftId}/${car}`}
                    >
                      Waiting for remaining legs — {carSeatLabel(car)}
                    </a>
                  );
                })}
              </div>
            )
          }
        >
          {shift.legs.length === 1
            ? shift.invoices.map((inv) => renderInvoice(inv))
            : shift.legs.map((leg) => (
                <Folder
                  key={`${shift.shiftId}-${leg.leg}`}
                  kicker={formatJobDate(leg.invoices[0]?.jobDate)}
                  label={leg.label}
                  detail={leg.totals.length ? `${leg.invoices.length} on this leg` : undefined}
                >
                  {leg.invoices.map((inv) => renderInvoice(inv))}
                </Folder>
              ))}
        </Folder>
      ))}
    </ul>
  );
}

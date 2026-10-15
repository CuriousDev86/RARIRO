"use client";

import { carSeatLabel, formatJobDate, hoursMatch, invoiceBadgeStatus, type CarLegUnit } from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";
import { awaitingNextLegStart, invoiceSeatPayment } from "@/lib/invoice-duty";
import type { ReactNode } from "react";
import { CarLegBody, crewLine } from "./car-leg-body";
import { InvoiceBody } from "./invoice-body";
import { StatusPill } from "./status-pill";

function unitTitle(inv: InvoiceListItem) {
  return inv.title?.trim() || `${formatJobDate(inv.job_date)} · ${inv.trip_reference ?? "No reference"}`;
}

/** Grey: the hours can’t be compared until each seat’s next leg has a start time. */
function unitHoursPending(unit: CarLegUnit<InvoiceListItem>): string | null {
  if (!unit.driver || !unit.passenger) return null;
  const waiting = [unit.driver, unit.passenger].filter(awaitingNextLegStart);
  if (waiting.length === 0) return null;
  const names = waiting.map((i) => i.owner_name).join(" and ");
  return `Hours run until the next start at PUP — waiting for ${names} to fill in the next leg.`;
}

/** Red on the dashboard only. Null when the hours agree or one side is unknown. */
function unitHoursWarning(unit: CarLegUnit<InvoiceListItem>): string | null {
  if (!unit.driver || !unit.passenger) return null;
  if (unitHoursPending(unit)) return null;
  const d = invoiceSeatPayment(unit.driver).hours;
  const p = invoiceSeatPayment(unit.passenger).hours;
  if (d == null || p == null || hoursMatch(d, p)) return null;
  return `Hours don’t match — driver ${d}, passenger ${p}. Return both to fix, or the passenger files separately.`;
}

export function printHref(unit: CarLegUnit<InvoiceListItem>): string {
  return unit.joint && unit.tripId && unit.carPosition
    ? `/exports/car/${unit.tripId}/${unit.carPosition}`
    : `/exports/print/${unit.invoices[0]?.id}`;
}

export function CarLegCard({
  unit,
  open,
  onToggle,
  summary,
  actions,
  children,
}: {
  unit: CarLegUnit<InvoiceListItem>;
  open: boolean;
  onToggle: () => void;
  summary?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const first = unit.invoices[0];
  if (!first) return null;
  const statuses = [...new Set(unit.invoices.map((i) => i.status))];
  const warning = unitHoursWarning(unit);
  const pending = unitHoursPending(unit);
  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {statuses.map((s) => (
              <StatusPill key={s} status={s} kind="invoice" />
            ))}
            {first.status === "accepted" && first.shift_id && first.shift_invoice_ready === false ? (
              <StatusPill status="waiting_shift" />
            ) : null}
            {first.origin === "admin" ? (
              <StatusPill status="admin_invoice" />
            ) : !first.assignment_id ? (
              <StatusPill status="custom" />
            ) : first.files_separately ? (
              <StatusPill status="files_separately" />
            ) : null}
            <span className="text-xs uppercase tracking-wide text-[#8b9aab]">
              {unit.carPosition ? `${carSeatLabel(unit.carPosition)} car` : first.owner_role}
            </span>
          </div>
          <p className="mt-1 font-medium">{unitTitle(unit.driver ?? first)}</p>
          <p className="mt-1 text-sm text-[#8b9aab]">
            {unit.invoices.length > 1 || first.assignment_id ? crewLine(unit.invoices) : first.owner_name}
          </p>
          {summary}
          {warning ? <p className="mt-1 text-sm text-[#c44b3c]">{warning}</p> : null}
          {pending ? <p className="mt-1 text-sm text-[#8b9aab]">{pending}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={onToggle}>
            {open ? "Hide report" : "View report"}
          </button>
          {actions}
        </div>
      </div>
      {open ? (
        <div className="border-t border-[#243041] px-5 py-4">
          {unit.joint ? (
            <CarLegBody invoices={unit.invoices} />
          ) : (
            <InvoiceBody
              events={first.events}
              expenses={first.expenses}
              noExpenses={first.no_expenses}
              hourlyRate={first.hourly_rate}
              includeHomeBase={first.include_home_base !== false}
              firstMovement={first.first_movement !== false}
              paidUntilOccurredAt={first.paid_until_occurred_at}
            />
          )}
          {children}
        </div>
      ) : null}
    </li>
  );
}

export function seatStateLine(unit: CarLegUnit<InvoiceListItem>): string {
  return unit.invoices
    .map((i) => {
      const state = invoiceBadgeStatus(i.status, i.ready_at) === "ready" ? "ready" : "still filling in";
      return `${i.owner_name}: ${state}`;
    })
    .join(" · ");
}

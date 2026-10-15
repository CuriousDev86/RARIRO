import { reportHours, reportMiles, seatPayment, shiftSeatPayment, type ReportTiming, type SeatPayment } from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";

export function invoiceTiming(inv: InvoiceListItem): ReportTiming {
  return {
    events: inv.events,
    includeHomeBase: inv.include_home_base !== false,
    firstMovement: inv.first_movement !== false,
    paidUntilOccurredAt: inv.paid_until_occurred_at,
  };
}

/** Stays out overnight, but the next leg’s start at PUP isn’t filled in yet, so the hours are not final. */
export function awaitingNextLegStart(inv: InvoiceListItem): boolean {
  return inv.include_home_base === false && !inv.paid_until_occurred_at;
}

export function invoiceSeatPayment(inv: InvoiceListItem): SeatPayment {
  const timing = invoiceTiming(inv);
  const expenses = inv.no_expenses ? 0 : inv.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  return seatPayment({
    hours: reportHours(timing),
    miles: reportMiles(timing),
    hourlyRate: inv.hourly_rate,
    ownerRole: inv.owner_role,
    expenses,
  });
}

export function invoicesSeatPayment(invoices: InvoiceListItem[]): SeatPayment {
  return shiftSeatPayment(
    invoices.map((inv) => {
      const pay = invoiceSeatPayment(inv);
      return {
        hours: pay.hours,
        miles: pay.miles,
        hourlyRate: pay.hourlyRate,
        ownerRole: inv.owner_role,
        expenses: pay.expenses,
      };
    }),
  );
}

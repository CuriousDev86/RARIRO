import {
  hoursFromEvents,
  milesFromEvents,
  pickVisibleTransitEvents,
  seatPayment,
  shiftSeatPayment,
  type SeatPayment,
} from "@rariro/domain";
import type { InvoiceListItem } from "@/app/actions/invoices";

function visibleEvents(inv: InvoiceListItem) {
  return pickVisibleTransitEvents(inv.events, inv.include_home_base !== false, {
    firstMovement: inv.first_movement !== false,
  });
}

export function invoiceSeatPayment(inv: InvoiceListItem): SeatPayment {
  const events = visibleEvents(inv);
  const expenses = inv.no_expenses ? 0 : inv.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  return seatPayment({
    hours: hoursFromEvents(
      events.map((e) => ({ occurredAt: e.occurred_at })),
      inv.include_home_base === false ? inv.paid_until_occurred_at : null,
    ),
    miles: milesFromEvents(events.map((e) => ({ odometer: e.odometer }))),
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

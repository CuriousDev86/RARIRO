/**
 * RARIRO OPS — transit report / invoice
 *
 * Each accepted assignment files their own invoice against the trip.
 * The Word-style pack is a "transit report"; review/pay status is the invoice.
 *
 * Owner is always listed first. Lead/rear car titles come from the trip
 * (one-car trips only show Rear). Hours = first event time → last event time.
 *
 * Pay: hours × the owner’s hourly rate (set by admin on People). Mileage photos
 * are not used.
 */

import { CarPosition, formatJobDate } from "./trip";
import { FieldRole, TripRole } from "./roles";

export const InvoiceOrigin = {
  Staff: "staff",
  Admin: "admin",
} as const;

export type InvoiceOrigin = (typeof InvoiceOrigin)[keyof typeof InvoiceOrigin];

export const InvoiceStatus = {
  Draft: "draft",
  InReview: "in_review",
  Returned: "returned",
  Accepted: "accepted",
  Exported: "exported",
} as const;

export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const ExportKind = {
  Standard: "standard",
  Forced: "forced",
} as const;

export type ExportKind = (typeof ExportKind)[keyof typeof ExportKind];

export const StaffWorkingStatuses: InvoiceStatus[] = [
  InvoiceStatus.Draft,
  InvoiceStatus.InReview,
  InvoiceStatus.Returned,
  InvoiceStatus.Accepted,
];

export const HistoryStatuses: InvoiceStatus[] = [InvoiceStatus.Exported];

export type InvoiceEvent = {
  id: string;
  label: string;
  location: string | null;
  occurredAt: string | null;
  odometer: number | null;
};

export type ExpenseLine = {
  id: string;
  occurredAt: string | null;
  details: string;
  location: string | null;
  amount: number;
};

export type Invoice = {
  id: string;
  origin: InvoiceOrigin;
  status: InvoiceStatus;
  /** The trip this invoice hangs off. Many invoices share one trip. */
  tripId: string | null;
  assignmentId: string | null;
  ownerId: string;
  /** Seat on this trip (not an account type). */
  ownerRole: FieldRole;
  carPosition: CarPosition | null;
  tripLeg: number | null;
  counterpartId: string | null;
  counterpartName: string | null;
  ownerName: string;
  tripReference: string | null;
  route: string | null;
  jobDate: string | null;
  title: string | null;
  noExpenses: boolean;
  expenses: ExpenseLine[];
  events: InvoiceEvent[];
  lastSubmittedSnapshot: string | null;
  returnReason: string | null;
  exportKind: ExportKind | null;
  exportedAt: string | null;
  /** GBP per hour, copied from the owner’s profile when the report is filed. */
  hourlyRate: number | null;
};

export const DEFAULT_TRANSIT_EVENTS = [
  "UK team on way to location",
  "UK team arrived PuP",
  "UK team on route to DoP",
  "UK team arrived at DoP",
  "UK team departing for home base",
  "UK team at home base",
] as const;

export function defaultInvoiceTitle(params: {
  jobDate?: string | null;
  leg?: number | null;
  reference?: string | null;
  route?: string | null;
}): string {
  const parts = [
    formatJobDate(params.jobDate) !== "No date" ? formatJobDate(params.jobDate) : null,
    params.leg ? `Leg ${params.leg}` : null,
    params.reference?.trim() || null,
  ].filter((p): p is string => Boolean(p));
  return parts.join(" · ");
}

/** Title without the route — route is shown on its own line under the heading. */
export function displayInvoiceTitle(
  title: string | null | undefined,
  params: { jobDate?: string | null; leg?: number | null; reference?: string | null; route?: string | null },
): string {
  const raw = title?.trim() || defaultInvoiceTitle(params);
  const route = params.route?.trim();
  if (route && raw.endsWith(` · ${route}`)) {
    return raw.slice(0, raw.length - ` · ${route}`.length);
  }
  return raw;
}

export function displayStatus(status: InvoiceStatus): string {
  switch (status) {
    case InvoiceStatus.InReview:
      return "In review";
    case InvoiceStatus.Returned:
      return "Returned — needs update";
    case InvoiceStatus.Accepted:
      return "Accepted";
    case InvoiceStatus.Draft:
      return "Draft";
    case InvoiceStatus.Exported:
      return "Exported";
  }
}

export function exportHistoryLabel(invoice: Pick<Invoice, "exportKind">): string {
  return invoice.exportKind === ExportKind.Forced ? "Force exported" : "Exported";
}

/** Owner always listed first so the invoice cannot be mistaken for the other crew member. */
export function crewDisplayOrder(invoice: Pick<Invoice, "ownerName" | "ownerRole" | "counterpartName">): {
  primary: { name: string; role: FieldRole };
  secondary: { name: string; role: FieldRole } | null;
} {
  const otherRole: FieldRole =
    invoice.ownerRole === TripRole.Driver ? TripRole.Passenger : TripRole.Driver;
  return {
    primary: { name: invoice.ownerName, role: invoice.ownerRole },
    secondary: invoice.counterpartName
      ? { name: invoice.counterpartName, role: otherRole }
      : null,
  };
}

export function hoursFromEvents(events: Pick<InvoiceEvent, "occurredAt">[]): number | null {
  const times = events
    .map((e) => e.occurredAt)
    .filter((t): t is string => Boolean(t))
    .map((t) => Date.parse(t))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);
  if (times.length < 2) return null;
  const hours = (times[times.length - 1] - times[0]) / 3_600_000;
  return Math.round(hours * 100) / 100;
}

/** Journey miles from first to last odometer reading in event order. */
export function milesFromEvents(events: Pick<InvoiceEvent, "odometer">[]): number | null {
  const readings = events
    .map((e) => e.odometer)
    .filter((n): n is number => n != null && Number.isFinite(n));
  if (readings.length < 2) return null;
  const miles = readings[readings.length - 1] - readings[0];
  if (miles < 0) return null;
  return Math.round(miles * 100) / 100;
}

/** Time pay = hours × hourly rate. Missing hours or rate means no time pay. */
export function timePay(hours: number | null, hourlyRate: number | null): number | null {
  if (hours == null || hourlyRate == null || !Number.isFinite(hours) || !Number.isFinite(hourlyRate) || hourlyRate < 0) {
    return null;
  }
  return Math.round(hours * hourlyRate * 100) / 100;
}

export function serializeForCompare(
  invoice: Pick<
    Invoice,
    "events" | "expenses" | "noExpenses" | "tripReference" | "route" | "jobDate" | "counterpartId" | "title"
  >,
): string {
  return JSON.stringify({
    title: invoice.title ?? null,
    tripReference: invoice.tripReference,
    route: invoice.route,
    jobDate: invoice.jobDate,
    counterpartId: invoice.counterpartId,
    noExpenses: invoice.noExpenses,
    expenses: invoice.expenses.map((e) => ({
      occurredAt: e.occurredAt,
      details: e.details,
      location: e.location,
      amount: e.amount,
    })),
    events: invoice.events.map((e) => ({
      label: e.label,
      location: e.location,
      occurredAt: e.occurredAt,
      odometer: e.odometer,
    })),
  });
}

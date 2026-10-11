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

import { shiftLabel } from "./shift";
import { assignmentOccupiesSeat, CarPosition, compareJobThenLeg, formatJobDate, type AssignmentStatus } from "./trip";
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

export const JOURNEY_TRANSIT_EVENTS = [
  "UK team on way to location",
  "UK team arrived PuP",
  "UK team on route to DoP",
  "UK team arrived at DoP",
] as const;

/** Later legs already start at the overnight PuP — not “on the way to location”. */
export const LATER_LEG_JOURNEY_EVENTS = [
  "UK team start task at PuP",
  "UK team on route to DoP",
  "UK team arrived at DoP",
] as const;

export const FINISH_TASK_EVENT = "UK team finish task";

export const HOME_BASE_TRANSIT_EVENTS = [
  "UK team heading back to base",
  "UK team back at base",
] as const;

export const DEFAULT_TRANSIT_EVENTS = [...JOURNEY_TRANSIT_EVENTS, ...HOME_BASE_TRANSIT_EVENTS] as const;

export function isHomeBaseEvent(label: string): boolean {
  return (HOME_BASE_TRANSIT_EVENTS as readonly string[]).includes(label);
}

export function isFinishTaskEvent(label: string): boolean {
  return label === FINISH_TASK_EVENT;
}

export function isFirstMovementOnlyEvent(label: string): boolean {
  return label === "UK team on way to location" || label === "UK team arrived PuP";
}

/**
 * Leg 1: on the way → PuP → DoP.
 * Leg 2+: start at PuP → DoP (already on site from the overnight).
 * Last / only leg then adds heading back and back at base.
 * Earlier stay-out legs add finish task instead of home base.
 */
export function transitEventsForLeg(
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
): readonly string[] {
  const journey = opts.firstMovement === false ? LATER_LEG_JOURNEY_EVENTS : JOURNEY_TRANSIT_EVENTS;
  return includeHomeBase ? [...journey, ...HOME_BASE_TRANSIT_EVENTS] : [...journey, FINISH_TASK_EVENT];
}

export function invoiceFillGuide(params: {
  includeHomeBase: boolean;
  leg?: number | null;
  lastLeg?: number | null;
  nextReference?: string | null;
  nextRoute?: string | null;
}): { kicker: string; body: string } {
  const leg = params.leg && params.leg > 0 ? params.leg : 1;
  const last = params.lastLeg && params.lastLeg > 0 ? params.lastLeg : leg;
  if (params.includeHomeBase && last <= 1) {
    return {
      kicker: `Leg ${leg} · one report for this duty`,
      body: "Fill start through drop, then heading back to base and back at base. Save draft, copy to the driver if you are the passenger, then send for review.",
    };
  }
  if (!params.includeHomeBase) {
    const next = [params.nextReference, params.nextRoute].filter((p) => Boolean(p?.trim())).join(" · ");
    const start = leg > 1 ? "Fill from start task at PuP through drop, including Finish task." : "Fill this run to the overnight stop, including Finish task.";
    return {
      kicker: `Leg ${leg} of ${last} · this movement only`,
      body: next
        ? `${start} Do not fill home base here. The next report is ${next}.`
        : `${start} Home base is on the last leg.`,
    };
  }
  return {
    kicker: `Leg ${leg} of ${last} · last leg, going home`,
    body:
      leg > 1
        ? "Fill from start task at PuP through drop, then heading back to base and back at base."
        : "Fill from the start of this movement through drop, then heading back to base and back at base.",
  };
}

/**
 * Warn only when this was a later last-leg report (Leg 2+) that someone had
 * accepted or started, and admin then added another leg. Leg 1 never warns.
 * Once Finish task is on the draft, the report has already adapted.
 */
export function shouldWarnLastLegBecameOvernight(params: {
  tripLeg: number;
  isLast: boolean;
  hasFinishTask: boolean;
  hasHomeBaseRows: boolean;
  crewHadStartedOrAccepted: boolean;
}): boolean {
  if (params.tripLeg < 2) return false;
  if (params.isLast) return false;
  if (params.hasFinishTask) return false;
  if (!params.hasHomeBaseRows) return false;
  if (!params.crewHadStartedOrAccepted) return false;
  return true;
}

export function shiftShapeChangeNotice(params: { nextReference?: string | null }): string {
  const next = params.nextReference?.trim();
  return next
    ? `Admin added another leg (${next}). This report now stops at Finish task. Home base moves to the last leg. Times you already entered stay.`
    : "Admin added another leg. This report now stops at Finish task. Home base moves to the last leg. Times you already entered stay.";
}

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

export function sumNullable(values: (number | null | undefined)[]): number | null {
  const nums = values.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((sum, n) => sum + n, 0) * 100) / 100;
}

export type InvoiceShiftSlice = {
  id: string;
  shiftId: string | null;
  tripLeg: number | null;
  jobDate: string | null;
  tripReference: string | null;
  ownerKey: string;
  ownerName: string;
  hours: number | null;
  miles: number | null;
  shiftCardLabel?: string | null;
  shiftInvoiceReady?: boolean;
};

/** True when this person has no unfinished assigned legs left on the shift. */
export function personShiftInvoiceReady(params: {
  userId: string;
  assignments: { tripId: string; userId: string; status: AssignmentStatus }[];
  invoices: { tripId?: string | null; ownerId?: string; status: string }[];
  /** Occupying seats on other shifts must not block this duty’s shift invoice. */
  tripIds?: string[];
}): boolean {
  const scoped = params.tripIds
    ? params.assignments.filter((a) => params.tripIds!.includes(a.tripId))
    : params.assignments;
  const seats = scoped.filter(
    (a) => a.userId === params.userId && assignmentOccupiesSeat(a.status as AssignmentStatus),
  );
  if (seats.length === 0) return false;
  return seats.every((seat) =>
    params.invoices.some(
      (inv) =>
        inv.ownerId === params.userId &&
        inv.tripId === seat.tripId &&
        (inv.status === InvoiceStatus.Accepted || inv.status === InvoiceStatus.Exported),
    ),
  );
}

export type PersonDutyTotal = {
  ownerKey: string;
  ownerName: string;
  hours: number | null;
  miles: number | null;
};

export function personDutyTotals(
  invoices: Pick<InvoiceShiftSlice, "ownerKey" | "ownerName" | "hours" | "miles">[],
): PersonDutyTotal[] {
  const map = new Map<string, PersonDutyTotal>();
  for (const inv of invoices) {
    const cur = map.get(inv.ownerKey) ?? {
      ownerKey: inv.ownerKey,
      ownerName: inv.ownerName,
      hours: null,
      miles: null,
    };
    cur.hours = sumNullable([cur.hours, inv.hours]);
    cur.miles = sumNullable([cur.miles, inv.miles]);
    map.set(inv.ownerKey, cur);
  }
  return [...map.values()].sort((a, b) => a.ownerName.localeCompare(b.ownerName));
}

export function formatDutyTotals(totals: PersonDutyTotal[]): string {
  return totals
    .map((t) => {
      const parts = [t.hours != null ? `${t.hours}h` : null, t.miles != null ? `${t.miles} mi` : null].filter(Boolean);
      return parts.length ? `${t.ownerName} ${parts.join(" · ")}` : t.ownerName;
    })
    .join(" · ");
}

export function groupInvoicesByShift<T extends InvoiceShiftSlice>(invoices: T[]) {
  const map = new Map<string, T[]>();
  for (const inv of invoices) {
    const key = inv.shiftId ?? `solo:${inv.id}`;
    const list = map.get(key) ?? [];
    list.push(inv);
    map.set(key, list);
  }
  return [...map.entries()]
    .map(([shiftId, list]) => {
      const ordered = list.slice().sort((a, b) =>
        compareJobThenLeg({ jobDate: a.jobDate, leg: a.tripLeg }, { jobDate: b.jobDate, leg: b.tripLeg }),
      );
      const byLeg = new Map<number, T[]>();
      for (const inv of ordered) {
        const leg = inv.tripLeg ?? 0;
        const bucket = byLeg.get(leg) ?? [];
        bucket.push(inv);
        byLeg.set(leg, bucket);
      }
      const legs = [...byLeg.entries()]
        .sort(([a], [b]) => a - b)
        .map(([leg, invs]) => ({
          leg,
          label: [formatJobDate(invs[0].jobDate), leg ? `Leg ${leg}` : null, invs[0].tripReference ?? "No reference"]
            .filter(Boolean)
            .join(" · "),
          invoices: invs,
          totals: personDutyTotals(invs),
        }));
      const totals = personDutyTotals(ordered);
      return {
        shiftId,
        label:
          ordered[0]?.shiftCardLabel ||
          shiftLabel(
            ordered.map((i) => ({
              jobDate: i.jobDate,
              leg: i.tripLeg || 1,
              reference: i.tripReference ?? "",
            })),
          ),
        totals,
        totalsLabel: formatDutyTotals(totals),
        legs,
        invoices: ordered,
      };
    })
    .sort((a, b) =>
      compareJobThenLeg(
        { jobDate: a.invoices[0]?.jobDate, leg: a.invoices[0]?.tripLeg },
        { jobDate: b.invoices[0]?.jobDate, leg: b.invoices[0]?.tripLeg },
      ),
    );
}

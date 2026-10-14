/**
 * RARIRO OPS — transit report / invoice
 *
 * Each accepted assignment files their own invoice against the trip.
 * The Word-style pack is a "transit report"; review/pay status is the invoice.
 *
 * Owner is always listed first. Lead/rear car titles come from the trip
 * (one-car trips only show Rear). Hours = first event time → last event time,
 * and on a stay-out report through the next start at PUP when that stamp exists.
 *
 * Pay (print only): hours × the owner’s hourly rate (People), plus expenses on
 * that person’s report. Mileage is driver-only: miles → km × company km rate.
 * One payment sheet is one car (lead or rear), never both cars added together.
 */

import { wallClockEpoch } from "./clock";
import { shiftLabel } from "./shift";
import {
  assignmentOccupiesSeat,
  CarPosition,
  compareJobThenLeg,
  compareShiftLegOrder,
  formatJobDate,
  type AssignmentStatus,
} from "./trip";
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
  "UK team arrived PUP",
  "UK team on route to DOP",
  "UK team arrived at DOP",
] as const;

export const START_TASK_AT_PUP_EVENT = "UK team start task at PUP";

/** Later legs already start at the overnight PUP — not “on the way to location”. */
export const LATER_LEG_JOURNEY_EVENTS = [
  START_TASK_AT_PUP_EVENT,
  "UK team on route to DOP",
  "UK team arrived at DOP",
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

export function normalizeTransitLabel(label: string): string {
  return label.replaceAll("PuP", "PUP").replaceAll("DoP", "DOP");
}

/** First-movement and later-leg starts are the same journey slot when copying to a partner. */
export const JOURNEY_COPY_START_LABELS = [
  "UK team on way to location",
  "UK team arrived PUP",
  START_TASK_AT_PUP_EVENT,
] as const;

export function journeyCopyFamily(label: string): string {
  const n = normalizeTransitLabel(label);
  if ((JOURNEY_COPY_START_LABELS as readonly string[]).includes(n)) return "start";
  return n;
}

export function eventHasJourneyValue(row: {
  location?: string | null;
  occurredAt?: string | null;
  odometer?: number | null;
}): boolean {
  return Boolean(row.occurredAt) || row.odometer != null || Boolean(row.location?.trim());
}

/** Prefer an exact label, then another filled row in the same copy family (PUP start aliases). */
export function pickSourceEventForCopy<
  T extends { label: string; location?: string | null; occurredAt?: string | null; odometer?: number | null },
>(destLabel: string, source: T[]): T | undefined {
  const destN = normalizeTransitLabel(destLabel);
  const destFam = journeyCopyFamily(destLabel);
  const candidates = source.filter((row) => journeyCopyFamily(row.label) === destFam);
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => {
    const exact = Number(normalizeTransitLabel(b.label) === destN) - Number(normalizeTransitLabel(a.label) === destN);
    if (exact) return exact;
    return Number(eventHasJourneyValue(b)) - Number(eventHasJourneyValue(a));
  })[0];
}

export function applyJourneyCopy<
  T extends { label: string; location: string | null; occurredAt: string | null; odometer: number | null },
>(dest: T[], source: T[]): T[] {
  return dest.map((row) => {
    const from = pickSourceEventForCopy(row.label, source);
    if (!from) return row;
    return { ...row, location: from.location ?? null, occurredAt: from.occurredAt ?? null, odometer: from.odometer ?? null };
  });
}

export function isFirstMovementOnlyEvent(label: string): boolean {
  const n = normalizeTransitLabel(label);
  return n === "UK team on way to location" || n === "UK team arrived PUP";
}

/**
 * Leg 1: on the way → PUP → DOP.
 * Leg 2+: start at PUP → DOP (already on site from the overnight).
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

const TEMPLATE_TRANSIT_LABELS = new Set<string>([
  ...JOURNEY_TRANSIT_EVENTS,
  ...LATER_LEG_JOURNEY_EVENTS,
  FINISH_TASK_EVENT,
  ...HOME_BASE_TRANSIT_EVENTS,
]);

export function isVisibleTransitEvent(
  label: string,
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
): boolean {
  const n = normalizeTransitLabel(label);
  return (transitEventsForLeg(includeHomeBase, opts) as readonly string[]).includes(n);
}

/** Finish task, home base, or start-at-PUP rows left over after the car’s layout changed. */
export function isLayoutLeftoverEvent(
  label: string,
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
): boolean {
  const n = normalizeTransitLabel(label);
  if (!TEMPLATE_TRANSIT_LABELS.has(n) && !TEMPLATE_TRANSIT_LABELS.has(label)) return false;
  return !isVisibleTransitEvent(n, includeHomeBase, opts);
}

/** Display / fill order for a leg, ignoring stale duplicate sort_order values. */
export function sortEventsForLeg<T extends { label: string }>(
  rows: T[],
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
): T[] {
  const rank = new Map(transitEventsForLeg(includeHomeBase, opts).map((label, i) => [label, i]));
  return [...rows].sort(
    (a, b) => (rank.get(normalizeTransitLabel(a.label)) ?? 999) - (rank.get(normalizeTransitLabel(b.label)) ?? 999),
  );
}

/**
 * Cards to fill: current car layout only, one row per event.
 * Drops Finish task / start-at-PUP / home-base leftovers and duplicate labels
 * left from Unsent reports after the form changed.
 */
export function pickVisibleTransitEvents<T extends { label: string }>(
  rows: T[],
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
  prefer?: (row: T) => boolean,
): T[] {
  const eligible = rows.filter((e) => !isLayoutLeftoverEvent(e.label, includeHomeBase, opts));
  const byKey = new Map<string, T[]>();
  for (const row of eligible) {
    const key = normalizeTransitLabel(row.label);
    const list = byKey.get(key) ?? [];
    list.push(row);
    byKey.set(key, list);
  }
  const picked = [...byKey.values()].map((group) => group.find((r) => prefer?.(r)) ?? group[0]);
  return sortEventsForLeg(picked, includeHomeBase, opts);
}

/**
 * Re-number existing draft rows to the canonical leg list. Finish task must
 * never share sort_order with arrived at DOP (that swap showed on backlog).
 */
export function planDraftEventSync(
  existing: { id: string; label: string }[],
  includeHomeBase: boolean,
  opts: { firstMovement?: boolean } = {},
): { updates: { id: string; sort_order: number; label: string }[]; inserts: { label: string; sort_order: number }[] } {
  const canonical = [...transitEventsForLeg(includeHomeBase, opts)];
  const unused = new Map<string, { id: string; label: string }[]>();
  for (const row of existing) {
    const key = normalizeTransitLabel(row.label);
    const list = unused.get(key) ?? [];
    list.push(row);
    unused.set(key, list);
  }
  const updates: { id: string; sort_order: number; label: string }[] = [];
  const inserts: { label: string; sort_order: number }[] = [];
  const used = new Set<string>();
  canonical.forEach((label, sort_order) => {
    const row = unused.get(label)?.find((r) => !used.has(r.id));
    if (row) {
      used.add(row.id);
      updates.push({ id: row.id, sort_order, label });
    } else {
      inserts.push({ label, sort_order });
    }
  });
  let extra = canonical.length;
  for (const row of existing) {
    if (used.has(row.id)) continue;
    updates.push({ id: row.id, sort_order: extra++, label: normalizeTransitLabel(row.label) });
  }
  return { updates, inserts };
}

export function invoiceFillGuide(params: {
  includeHomeBase: boolean;
  firstMovement?: boolean;
  leg?: number | null;
  lastLeg?: number | null;
  nextReference?: string | null;
  nextRoute?: string | null;
}): { kicker: string; body: string } {
  const leg = params.leg && params.leg > 0 ? params.leg : 1;
  const last = params.lastLeg && params.lastLeg > 0 ? params.lastLeg : leg;
  const first = params.firstMovement !== false;
  const next = [params.nextReference, params.nextRoute].filter((p) => Boolean(p?.trim())).join(" · ");
  const start = first
    ? "Fill from on the way to location through drop"
    : "Fill from start task at PUP through drop";
  if (!params.includeHomeBase) {
    return {
      kicker: `Leg ${leg} of ${last} · this car stays out`,
      body: next
        ? `${start}, including Finish task. Do not fill home base. The same pair’s next report is ${next}.`
        : `${start}, including Finish task. Home base is on this car’s later report.`,
    };
  }
  if (first && last <= 1) {
    return {
      kicker: `Leg ${leg} · one report for this duty`,
      body: `${start}, then heading back to base and back at base. Save draft, copy to the driver if you are the passenger, then send for review.`,
    };
  }
  return {
    kicker: first
      ? `Leg ${leg} of ${last} · this car returns to base`
      : `Leg ${leg} of ${last} · last movement for this car, going home`,
    body: `${start}, then heading back to base and back at base.`,
  };
}

/**
 * Prompt when the car’s crew layout no longer matches the draft (stay-out vs
 * return-to-base, or on-the-way vs start at PUP). Skip until someone accepted.
 */
export function shouldWarnCarLayoutChange(params: {
  includeHomeBase: boolean;
  firstMovement: boolean;
  hasFinishTask: boolean;
  hasHomeBaseRows: boolean;
  hasOnWay: boolean;
  hasStartAtPuP: boolean;
  crewHadStartedOrAccepted: boolean;
}): boolean {
  if (!params.crewHadStartedOrAccepted) return false;
  if (!params.includeHomeBase && params.hasHomeBaseRows && !params.hasFinishTask) return true;
  if (params.includeHomeBase && params.hasFinishTask && !params.hasHomeBaseRows) return true;
  if (params.firstMovement && params.hasStartAtPuP && !params.hasOnWay) return true;
  if (!params.firstMovement && params.hasOnWay && !params.hasStartAtPuP) return true;
  return false;
}

export function carLayoutChangeNotice(params: {
  includeHomeBase: boolean;
  firstMovement: boolean;
  nextReference?: string | null;
}): string {
  const next = params.nextReference?.trim();
  if (!params.includeHomeBase) {
    return next
      ? `This car stays out with the same pair. This report now stops at Finish task. Home base is on a later report (${next}). Times you already entered stay.`
      : "This car stays out with the same pair. This report now stops at Finish task. Home base is on a later report for this car. Times you already entered stay.";
  }
  if (params.firstMovement) {
    return "This car returns to base on this report (a partner is not on the next sequential leg). Fill on the way through back at base. Times you already entered stay.";
  }
  return "This car returns to base after this movement. Fill from start task at PUP through back at base. Times you already entered stay.";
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

export function eventOccurredAt(event: {
  occurredAt?: string | null;
  occurred_at?: string | null;
}): string | null {
  return event.occurredAt ?? event.occurred_at ?? null;
}

export function startTaskAtPupOccurredAt(
  events: Array<{ label: string; occurredAt?: string | null; occurred_at?: string | null }>,
): string | null {
  for (const event of events) {
    if (normalizeTransitLabel(event.label) !== START_TASK_AT_PUP_EVENT) continue;
    const stamp = eventOccurredAt(event);
    if (stamp) return stamp;
  }
  return null;
}

/**
 * Stay-out reports stay on the clock until the same person starts the next
 * sequential task at PUP. Return-to-base reports ignore later stamps.
 */
export function stayOutPaidUntilOccurredAt(params: {
  includeHomeBase: boolean;
  jobDate: string | null;
  tripLeg: number | null;
  laterReports: Array<{
    jobDate: string | null;
    tripLeg: number | null;
    events: Array<{ label: string; occurredAt?: string | null; occurred_at?: string | null }>;
  }>;
}): string | null {
  if (params.includeHomeBase) return null;
  const next = params.laterReports
    .filter(
      (report) =>
        compareShiftLegOrder(
          { jobDate: params.jobDate, leg: params.tripLeg },
          { jobDate: report.jobDate, leg: report.tripLeg },
        ) < 0,
    )
    .sort((a, b) =>
      compareShiftLegOrder(
        { jobDate: a.jobDate, leg: a.tripLeg },
        { jobDate: b.jobDate, leg: b.tripLeg },
      ),
    )[0];
  return next ? startTaskAtPupOccurredAt(next.events) : null;
}

export function hoursFromEvents(
  events: Array<{ occurredAt?: string | null; occurred_at?: string | null }>,
  paidUntilOccurredAt?: string | null,
): number | null {
  const times = events
    .map((e) => eventOccurredAt(e))
    .concat(paidUntilOccurredAt ? [paidUntilOccurredAt] : [])
    .filter((t): t is string => Boolean(t))
    .map((t) => wallClockEpoch(t))
    .filter((n): n is number => n != null)
    .sort((a, b) => a - b);
  if (times.length < 2) return null;
  const hours = (times[times.length - 1] - times[0]) / 3_600_000;
  return Math.round(hours * 100) / 100;
}

/**
 * Journey rows run in order. The first row whose time is earlier than the row
 * before (usually a time after midnight still dated on the job day).
 */
export function firstBackwardsEvent(
  events: Array<{ label: string; occurredAt?: string | null; occurred_at?: string | null }>,
): { index: number; label: string } | null {
  let previous: number | null = null;
  for (let i = 0; i < events.length; i++) {
    const stamp = eventOccurredAt(events[i]);
    const at = stamp ? wallClockEpoch(stamp) : null;
    if (at == null) continue;
    if (previous != null && at < previous) return { index: i, label: events[i].label };
    previous = at;
  }
  return null;
}

/** Journey miles from first to last odometer reading (vehicle miles). */
export function milesFromEvents(events: Pick<InvoiceEvent, "odometer">[]): number | null {
  const readings = events
    .map((e) => e.odometer)
    .filter((n): n is number => n != null && Number.isFinite(n));
  if (readings.length < 2) return null;
  const miles = readings[readings.length - 1] - readings[0];
  if (miles < 0) return null;
  return Math.round(miles * 100) / 100;
}

/** Printed/exported invoices convert those miles to kilometres. */
export const MILES_TO_KM = 1.609344;

export function milesToKm(miles: number): number {
  return Math.round(miles * MILES_TO_KM * 100) / 100;
}

export function kmFromEvents(events: Pick<InvoiceEvent, "odometer">[]): number | null {
  const miles = milesFromEvents(events);
  return miles == null ? null : milesToKm(miles);
}

/** Time pay = hours × hourly rate. Missing hours or rate means no time pay. */
export function timePay(hours: number | null, hourlyRate: number | null): number | null {
  if (hours == null || hourlyRate == null || !Number.isFinite(hours) || !Number.isFinite(hourlyRate) || hourlyRate < 0) {
    return null;
  }
  return Math.round(hours * hourlyRate * 100) / 100;
}

/** Company mileage rate for print/export. Field entry stays in miles. */
export const KM_PAY_RATE_GBP = 0.3;

/** Mileage money is only for the driver of that car. */
export function mileagePay(km: number | null, ownerRole: string | null | undefined): number | null {
  if (ownerRole !== TripRole.Driver) return null;
  if (km == null || !Number.isFinite(km) || km < 0) return null;
  return Math.round(km * KM_PAY_RATE_GBP * 100) / 100;
}

export type SeatPayment = {
  hours: number | null;
  hourlyRate: number | null;
  timePay: number | null;
  miles: number | null;
  km: number | null;
  mileagePay: number | null;
  expenses: number;
  owed: number | null;
};

export type SeatPaymentLeg = {
  hours: number | null;
  miles: number | null;
  hourlyRate: number | null;
  ownerRole: string | null;
  expenses: number;
};

export function seatPayment(input: SeatPaymentLeg): SeatPayment {
  const km = input.miles == null ? null : milesToKm(input.miles);
  const time = timePay(input.hours, input.hourlyRate);
  const mileage = mileagePay(km, input.ownerRole);
  const expenses = Number.isFinite(input.expenses) ? Math.round(input.expenses * 100) / 100 : 0;
  const owedParts: (number | null)[] = [time, mileage];
  if (expenses) owedParts.push(expenses);
  return {
    hours: input.hours,
    hourlyRate: input.hourlyRate,
    timePay: time,
    miles: input.miles,
    km,
    mileagePay: mileage,
    expenses,
    owed: sumNullable(owedParts),
  };
}

/** One person’s pay across legs in a single car. Driver miles only; never mix cars. */
export function shiftSeatPayment(legs: SeatPaymentLeg[]): SeatPayment {
  const hours = sumNullable(legs.map((l) => l.hours));
  const rates = [...new Set(legs.map((l) => l.hourlyRate).filter((r): r is number => r != null))];
  const driverMiles = sumNullable(legs.filter((l) => l.ownerRole === TripRole.Driver).map((l) => l.miles));
  const expenses = Math.round(legs.reduce((sum, l) => sum + (Number(l.expenses) || 0), 0) * 100) / 100;
  const drove = driverMiles != null;
  const total = seatPayment({
    hours,
    hourlyRate: rates[0] ?? null,
    miles: drove ? driverMiles : null,
    ownerRole: drove ? TripRole.Driver : (legs[0]?.ownerRole ?? null),
    expenses,
  });
  if (rates.length <= 1) return total;
  // Rate changed mid-shift: each leg is paid at the rate frozen on that leg.
  const time = sumNullable(legs.map((l) => timePay(l.hours, l.hourlyRate)));
  return {
    ...total,
    hourlyRate: null,
    timePay: time,
    owed: sumNullable([time, total.mileagePay, ...(total.expenses ? [total.expenses] : [])]),
  };
}

export function carSeatLabel(position: string | null | undefined): string {
  if (position === CarPosition.Lead) return "Lead";
  if (position === CarPosition.Rear) return "Rear";
  return "Car";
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
  car_position?: string | null;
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
        compareShiftLegOrder({ jobDate: a.jobDate, leg: a.tripLeg }, { jobDate: b.jobDate, leg: b.tripLeg }),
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

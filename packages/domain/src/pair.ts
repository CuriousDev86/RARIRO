/**
 * RARIRO OPS — one car, one leg: driver and passenger file together
 *
 * Each seat fills its own report (the passenger may copy the driver’s journey).
 * A seat presses Ready. When both seats in the car are Ready, the pair goes to
 * review together. Until then the ready seat can retract and edit.
 *
 * Hours must match between the two seats. Miles come from the driver only and
 * expenses stay with whoever logged them, so neither blocks the pair.
 * A seat that worked different hours files separately: that report goes to
 * review alone and prints as its own PDF, never inside the joint invoice.
 */

import { assignmentOccupiesSeat, compareShiftLegOrder, type AssignmentStatus } from "./trip";
import {
  eventOccurredAt,
  hoursFromEvents,
  InvoiceStatus,
  milesFromEvents,
  pickVisibleTransitEvents,
} from "./invoice";
import { TripRole } from "./roles";

type TimedEvent = {
  label: string;
  occurredAt?: string | null;
  occurred_at?: string | null;
  odometer?: number | null;
};

export type ReportTiming<T extends TimedEvent = TimedEvent> = {
  events: T[];
  includeHomeBase: boolean;
  firstMovement: boolean;
  /** Stay-out only: the next start at PUP. Ignored when the report returns to base. */
  paidUntilOccurredAt?: string | null;
};

/** The rows the invoice shows. A stamped row wins over an empty duplicate. */
export function reportVisibleEvents<T extends TimedEvent>(report: ReportTiming<T>): T[] {
  return pickVisibleTransitEvents(
    report.events,
    report.includeHomeBase,
    { firstMovement: report.firstMovement },
    (e) => Boolean(eventOccurredAt(e)) || e.odometer != null,
  );
}

export function reportHours(report: ReportTiming): number | null {
  return hoursFromEvents(
    reportVisibleEvents(report),
    report.includeHomeBase ? null : (report.paidUntilOccurredAt ?? null),
  );
}

export function reportMiles(report: ReportTiming): number | null {
  return milesFromEvents(reportVisibleEvents(report).map((e) => ({ odometer: e.odometer ?? null })));
}

export function hoursMatch(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return false;
  return Math.round(a * 100) === Math.round(b * 100);
}

export type PairSeat = {
  role: string;
  status: InvoiceStatus;
  readyAt: string | null;
  filesSeparately: boolean;
  hours: number | null;
};

function seatEditable(seat: Pick<PairSeat, "status">): boolean {
  return seat.status === InvoiceStatus.Draft || seat.status === InvoiceStatus.Returned;
}

export function seatIsSent(seat: Pick<PairSeat, "status">): boolean {
  return (
    seat.status === InvoiceStatus.InReview ||
    seat.status === InvoiceStatus.Accepted ||
    seat.status === InvoiceStatus.Exported
  );
}

export function seatIsReady(seat: Pick<PairSeat, "status" | "readyAt">): boolean {
  return seatEditable(seat) && seat.readyAt != null;
}

function roleName(role: string): string {
  return role === TripRole.Driver ? "driver" : role === TripRole.Passenger ? "passenger" : "crewmate";
}

/** True when the two seats are filed as one joint report. */
export function seatsArePaired(mine: Pick<PairSeat, "filesSeparately">, partner: Pick<PairSeat, "filesSeparately"> | null): boolean {
  return partner != null && !mine.filesSeparately && !partner.filesSeparately;
}

export type ReadyCheck = { ok: true; sendNow: boolean } | { ok: false; reason: string };

/**
 * Report completeness is checked separately (canSubmitForReview). This only
 * covers the pair: when Ready sends, and whether the hours agree.
 */
export function canMarkReady(mine: PairSeat, partner: PairSeat | null): ReadyCheck {
  if (!seatEditable(mine)) return { ok: false, reason: "This report has already been sent." };
  if (mine.readyAt) return { ok: false, reason: "You are already ready. Retract to make changes." };
  if (!partner || !seatsArePaired(mine, partner)) return { ok: true, sendNow: true };
  if (!seatIsReady(partner) && !seatIsSent(partner)) return { ok: true, sendNow: false };
  // A report sent before Ready existed has no stored hours; the database lets it through too.
  if (partner.hours != null && !hoursMatch(mine.hours, partner.hours)) {
    const theirs = roleName(partner.role);
    return {
      ok: false,
      reason: `Your hours (${mine.hours ?? "—"}) don’t match the ${theirs}’s report (${partner.hours ?? "—"}). Fix your times, or file separately.`,
    };
  }
  return { ok: true, sendNow: true };
}

export type PairSeatState = "draft" | "returned" | "waiting_for_partner" | "partner_ready" | "sent";

export function pairSeatState(mine: PairSeat, partner: PairSeat | null): PairSeatState {
  if (seatIsSent(mine)) return "sent";
  if (seatIsReady(mine)) return "waiting_for_partner";
  if (mine.status === InvoiceStatus.Returned) return "returned";
  if (partner && seatsArePaired(mine, partner) && seatIsReady(partner)) return "partner_ready";
  return "draft";
}

/** Badge key for report lists: a ready seat shows as waiting, not as a plain draft. */
export function invoiceBadgeStatus(status: string, readyAt: string | null | undefined): string {
  return readyAt && (status === InvoiceStatus.Draft || status === InvoiceStatus.Returned) ? "ready" : status;
}

export type CarLegSeats = {
  jobDate: string | null;
  leg: number | null;
  driver: PairSeat | null;
  passenger: PairSeat | null;
  /** Someone sat in the passenger seat, so a passenger report is due. */
  passengerExpected?: boolean;
};

function seatCleared(seat: Pick<PairSeat, "status">): boolean {
  return seat.status === InvoiceStatus.Accepted || seat.status === InvoiceStatus.Exported;
}

/** "separate" and "hours" need the admin; "pending" and "no_driver" clear as reports arrive. */
export type ShiftCarBlock = { kind: "no_driver" | "separate" | "pending" | "hours"; message: string };

export function shiftCarBlockNeedsAdmin(block: ShiftCarBlock): boolean {
  return block.kind === "separate" || block.kind === "hours";
}

/**
 * Why one car’s shift invoice cannot be printed yet. Empty means it can.
 * Shown on the admin dashboard only — never on the invoice.
 * Unknown hours (a report sent before Ready stored them) are not treated as a mismatch.
 */
export function shiftCarInvoiceBlocks(legs: CarLegSeats[]): ShiftCarBlock[] {
  const blocks: ShiftCarBlock[] = [];
  const ordered = [...legs].sort((a, b) =>
    compareShiftLegOrder({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg }),
  );
  for (const leg of ordered) {
    const name = `Leg ${leg.leg ?? "—"}`;
    const seats = [leg.driver, leg.passenger].filter((s): s is PairSeat => s != null);
    if (!leg.driver) {
      blocks.push({ kind: "no_driver", message: `${name}: no driver report` });
      continue;
    }
    if (leg.passengerExpected && !leg.passenger) {
      blocks.push({ kind: "pending", message: `${name}: no passenger report yet` });
      continue;
    }
    const separate = seats.find((s) => s.filesSeparately);
    if (separate) {
      blocks.push({ kind: "separate", message: `${name}: the ${roleName(separate.role)} filed separately` });
      continue;
    }
    const pending = seats.find((s) => !seatCleared(s));
    if (pending) {
      blocks.push({ kind: "pending", message: `${name}: the ${roleName(pending.role)}’s report is not accepted yet` });
      continue;
    }
    if (
      leg.passenger &&
      leg.driver.hours != null &&
      leg.passenger.hours != null &&
      !hoursMatch(leg.driver.hours, leg.passenger.hours)
    ) {
      blocks.push({ kind: "hours", message: `${name}: driver and passenger hours don’t match` });
    }
  }
  return blocks;
}

type CarLegMember = {
  id: string;
  origin?: string | null;
  owner_role: string;
  trip_id?: string | null;
  assignment_id?: string | null;
  car_position?: string | null;
  files_separately?: boolean | null;
};

/** The driver and passenger of one car on one leg, shown and handled as one. */
export type CarLegUnit<T> = {
  key: string;
  tripId: string | null;
  carPosition: string | null;
  driver: T | null;
  passenger: T | null;
  invoices: T[];
  /** Both seats are here and filed together: one joint card and one joint PDF. */
  joint: boolean;
};

/**
 * Separately filed, custom and admin reports stay on their own. Order follows
 * the first report of each unit, driver first inside a unit.
 */
export function groupCarLegs<T extends CarLegMember>(invoices: T[]): CarLegUnit<T>[] {
  const units: CarLegUnit<T>[] = [];
  const byKey = new Map<string, CarLegUnit<T>>();
  for (const inv of invoices) {
    const pairable =
      inv.origin !== "admin" && inv.assignment_id && inv.trip_id && inv.car_position && !inv.files_separately;
    const key = pairable ? `${inv.trip_id}:${inv.car_position}` : `solo:${inv.id}`;
    let unit = byKey.get(key);
    const seat = inv.owner_role === TripRole.Driver ? "driver" : "passenger";
    if (unit && unit[seat]) unit = undefined;
    if (!unit) {
      unit = {
        key: byKey.has(key) ? `solo:${inv.id}` : key,
        tripId: inv.trip_id ?? null,
        carPosition: inv.car_position ?? null,
        driver: null,
        passenger: null,
        invoices: [],
        joint: false,
      };
      if (!byKey.has(key)) byKey.set(key, unit);
      units.push(unit);
    }
    unit[seat] = inv;
  }
  for (const unit of units) {
    unit.invoices = [unit.driver, unit.passenger].filter((i): i is T => i != null);
    unit.joint = unit.driver != null && unit.passenger != null && !unit.key.startsWith("solo:");
  }
  return units;
}

export type ShiftCrewLeg = {
  tripId: string;
  carId: string;
  position: string;
  leg: number;
  jobDate: string | null;
  driverId: string | null;
  passengerId: string | null;
};

/**
 * The same people in one car across a shift. Named after the car they started
 * in; each leg keeps the car (lead or rear) they were in on that leg.
 */
export type ShiftCrew = {
  key: string;
  firstPosition: string;
  memberIds: string[];
  legs: ShiftCrewLeg[];
};

export function shiftCrewKey(memberIds: string[]): string {
  return [...new Set(memberIds)].sort().join("_");
}

export function shiftCrews(params: {
  trips: { id: string; leg: number; jobDate: string | null }[];
  cars: { id: string; tripId: string; position: string }[];
  assignments: { tripId: string; carId: string; userId: string; role: string; status: string }[];
}): ShiftCrew[] {
  const byKey = new Map<string, ShiftCrew>();
  const trips = [...params.trips].sort((a, b) =>
    compareShiftLegOrder({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg }),
  );
  for (const trip of trips) {
    for (const car of params.cars.filter((c) => c.tripId === trip.id)) {
      const seated = params.assignments.filter(
        (a) => a.carId === car.id && assignmentOccupiesSeat(a.status as AssignmentStatus),
      );
      if (seated.length === 0) continue;
      const memberIds = [...new Set(seated.map((a) => a.userId))].sort();
      const key = shiftCrewKey(memberIds);
      const crew = byKey.get(key) ?? { key, firstPosition: car.position, memberIds, legs: [] };
      crew.legs.push({
        tripId: trip.id,
        carId: car.id,
        position: car.position,
        leg: trip.leg,
        jobDate: trip.jobDate,
        driverId: seated.find((a) => a.role === TripRole.Driver)?.userId ?? null,
        passengerId: seated.find((a) => a.role === TripRole.Passenger)?.userId ?? null,
      });
      byKey.set(key, crew);
    }
  }
  return [...byKey.values()].sort((a, b) => {
    const first = compareShiftLegOrder(
      { jobDate: a.legs[0]?.jobDate, leg: a.legs[0]?.leg },
      { jobDate: b.legs[0]?.jobDate, leg: b.legs[0]?.leg },
    );
    if (first !== 0) return first;
    return a.firstPosition === b.firstPosition ? 0 : a.firstPosition === "lead" ? -1 : 1;
  });
}

/** A shift invoice needs the same crew on two or more legs; otherwise the leg’s joint PDF is the invoice. */
export function crewHasShiftInvoice(crew: Pick<ShiftCrew, "legs">): boolean {
  return crew.legs.length >= 2;
}

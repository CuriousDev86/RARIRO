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

import { compareShiftLegOrder } from "./trip";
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

export function canRetractReady(mine: PairSeat): { ok: true } | { ok: false; reason: string } {
  if (!seatIsReady(mine)) return { ok: false, reason: "There is nothing to retract." };
  return { ok: true };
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
};

function seatCleared(seat: Pick<PairSeat, "status">): boolean {
  return seat.status === InvoiceStatus.Accepted || seat.status === InvoiceStatus.Exported;
}

/**
 * Why one car’s shift invoice cannot be printed yet. Empty means it can.
 * Shown on the admin dashboard only — never on the invoice.
 */
export function shiftCarInvoiceBlocks(legs: CarLegSeats[]): string[] {
  const reasons: string[] = [];
  const ordered = [...legs].sort((a, b) =>
    compareShiftLegOrder({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg }),
  );
  for (const leg of ordered) {
    const name = `Leg ${leg.leg ?? "—"}`;
    const seats = [leg.driver, leg.passenger].filter((s): s is PairSeat => s != null);
    if (!leg.driver) {
      reasons.push(`${name}: no driver report`);
      continue;
    }
    const separate = seats.find((s) => s.filesSeparately);
    if (separate) {
      reasons.push(`${name}: the ${roleName(separate.role)} filed separately`);
      continue;
    }
    const pending = seats.find((s) => !seatCleared(s));
    if (pending) {
      reasons.push(`${name}: the ${roleName(pending.role)}’s report is not accepted yet`);
      continue;
    }
    if (leg.passenger && !hoursMatch(leg.driver.hours, leg.passenger.hours)) {
      reasons.push(`${name}: driver and passenger hours don’t match`);
    }
  }
  return reasons;
}

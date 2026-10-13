/**
 * A shift is one continuous duty away from home: Leg 1 → Leg 2 → Leg 3…
 * Each leg is its own trip (own reference, date, route, crew). Crew can change
 * between legs. Admin still creates trips; “next leg” only links them.
 * Field may accept later legs early. Start waits until the previous leg is completed
 * (`shiftLegReadyToStart` in trip.ts).
 */
import { Actor, isAdmin } from "./roles";
import {
  Assignment,
  AssignmentStatus,
  assignmentCommittedToSeat,
  assignmentOccupiesSeat,
  CarPosition,
  compareHistoryNewestFirst,
  compareShiftLegOrder,
  crewFullyCompleted,
  formatJobDate,
  TripStatus,
} from "./trip";

export type ShiftTrip = {
  id: string;
  shiftId: string;
  reference: string;
  leg: number;
  jobDate: string | null;
  route: string | null;
  status: TripStatus;
};

export function nextShiftLeg(trips: Pick<ShiftTrip, "leg">[]): number {
  if (trips.length === 0) return 1;
  return Math.max(...trips.map((t) => t.leg)) + 1;
}

export function canAddShiftLeg(actor: Actor): boolean {
  return isAdmin(actor.accountRole);
}

/** No later leg on the same shift — or no shift at all (solo / custom report). */
export function tripIsLastShiftLeg(
  trip: Pick<ShiftTrip, "id" | "shiftId" | "leg">,
  shiftTrips: Pick<ShiftTrip, "id" | "shiftId" | "leg">[],
): boolean {
  if (!trip.shiftId) return true;
  return !shiftTrips.some((t) => t.shiftId === trip.shiftId && t.id !== trip.id && t.leg > trip.leg);
}

export function shiftIsClosed(trips: Pick<ShiftTrip, "status">[]): boolean {
  return trips.length > 0 && trips.every((t) => t.status === TripStatus.Closed);
}

/** Every open leg’s occupying crew has completed. Admin can close the whole shift as history. */
export function canCloseShiftAsHistory(
  trips: { status: TripStatus; assignments: Pick<Assignment, "status">[] }[],
): { ok: true } | { ok: false; reason: string } {
  if (trips.length === 0) {
    return { ok: false, reason: "This shift has no legs." };
  }
  if (trips.every((t) => t.status === TripStatus.Closed)) {
    return { ok: false, reason: "This shift is already closed." };
  }
  const open = trips.filter((t) => t.status !== TripStatus.Closed);
  if (open.some((t) => !crewFullyCompleted(t.assignments))) {
    return {
      ok: false,
      reason: "Every driver and passenger still on each open leg must complete before the shift can be closed.",
    };
  }
  return { ok: true };
}

export function continuingUserIds(
  previous: Pick<Assignment, "userId" | "status">[],
  next: Pick<Assignment, "userId" | "status">[],
): string[] {
  const wasOn = new Set(
    previous.filter((a) => assignmentOccupiesSeat(a.status)).map((a) => a.userId),
  );
  const nextIds = new Set(
    next.filter((a) => assignmentOccupiesSeat(a.status)).map((a) => a.userId),
  );
  return [...nextIds].filter((id) => wasOn.has(id)).sort();
}

export function groupByShiftId<T extends { shiftId: string | null }>(
  trips: T[],
): { shiftId: string; trips: T[] }[] {
  const map = new Map<string, T[]>();
  for (const trip of trips) {
    const key = trip.shiftId ?? `solo:${"id" in trip ? String((trip as { id?: string }).id) : map.size}`;
    const list = map.get(key) ?? [];
    list.push(trip);
    map.set(key, list);
  }
  return [...map.entries()].map(([shiftId, list]) => ({
    shiftId,
    trips: list.slice().sort((a, b) => {
      const aLeg = "leg" in a ? Number((a as { leg?: number }).leg ?? 0) : 0;
      const bLeg = "leg" in b ? Number((b as { leg?: number }).leg ?? 0) : 0;
      return aLeg - bLeg;
    }),
  }));
}

export function shiftLabel(trips: Pick<ShiftTrip, "jobDate" | "leg" | "reference">[]): string {
  if (trips.length === 0) return "Shift";
  const ordered = trips.slice().sort((a, b) => a.leg - b.leg);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const dates =
    first.jobDate && last.jobDate && first.jobDate.slice(0, 10) !== last.jobDate.slice(0, 10)
      ? `${formatJobDate(first.jobDate)} – ${formatJobDate(last.jobDate)}`
      : formatJobDate(first.jobDate);
  const legs = ordered.length === 1 ? `Leg ${first.leg}` : `Legs ${first.leg}–${last.leg}`;
  const ref = first.reference?.trim();
  return ref ? `${dates} · ${legs} · ${ref}` : `${dates} · ${legs}`;
}

export type FieldPastJobSlice = {
  id: string;
  shiftId: string | null;
  jobDate: string | null;
  leg: number;
  reference: string;
};

export type ShiftLegSummary = {
  shiftId: string;
  jobDate: string | null;
  leg: number;
  reference: string;
};

/**
 * Past jobs for one person: multi-leg shifts become one group labelled with
 * the first-leg reference and the first→last dates. Inner jobs stay first→last
 * for that person only. One-leg jobs and custom reports stay flat.
 */
export function groupFieldPastJobs<T extends FieldPastJobSlice>(
  jobs: T[],
  shiftLegs: ShiftLegSummary[] = [],
): Array<{
  key: string;
  shiftId: string | null;
  label: string;
  multiLeg: boolean;
  shiftLegCount: number;
  jobs: T[];
}> {
  const legsByShift = new Map<string, ShiftLegSummary[]>();
  for (const leg of shiftLegs) {
    const list = legsByShift.get(leg.shiftId) ?? [];
    list.push(leg);
    legsByShift.set(leg.shiftId, list);
  }
  for (const list of legsByShift.values()) {
    list.sort((a, b) => a.leg - b.leg);
  }

  const byKey = new Map<string, T[]>();
  for (const job of jobs) {
    const key = job.shiftId ?? `solo:${job.id}`;
    const list = byKey.get(key) ?? [];
    list.push(job);
    byKey.set(key, list);
  }

  return [...byKey.entries()]
    .map(([key, list]) => {
      const ordered = list.slice().sort((a, b) =>
        compareShiftLegOrder({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg }),
      );
      const shiftId = ordered[0]?.shiftId ?? null;
      const allLegs = shiftId ? (legsByShift.get(shiftId) ?? []) : [];
      const labelSource = allLegs.length > 0 ? allLegs : ordered;
      const last = labelSource[labelSource.length - 1];
      return {
        key,
        shiftId,
        label: shiftLabel(
          labelSource.map((row) => ({
            jobDate: row.jobDate,
            leg: row.leg,
            reference: row.reference,
          })),
        ),
        multiLeg: labelSource.length > 1,
        shiftLegCount: labelSource.length,
        jobs: ordered,
        sortJobDate: last?.jobDate ?? null,
        sortLeg: last?.leg ?? 0,
      };
    })
    .sort((a, b) =>
      compareHistoryNewestFirst(
        { jobDate: a.sortJobDate, leg: a.sortLeg },
        { jobDate: b.sortJobDate, leg: b.sortLeg },
      ),
    )
    .map((group) => ({
      key: group.key,
      shiftId: group.shiftId,
      label: group.label,
      multiLeg: group.multiLeg,
      shiftLegCount: group.shiftLegCount,
      jobs: group.jobs,
    }));
}

export type CarTransitLayout = {
  firstMovement: boolean;
  includeHomeBase: boolean;
};

export function occupyingCrewIds(seats: { userId: string; status: AssignmentStatus }[]): string[] {
  return [...new Set(seats.filter((s) => assignmentOccupiesSeat(s.status)).map((s) => s.userId))].sort();
}

export function sameOccupyingCrew(a: string[], b: string[]): boolean {
  return a.length > 0 && a.length === b.length && a.every((id, i) => id === b[i]);
}

function crewOnCarPosition(params: {
  tripId: string;
  position: CarPosition;
  tripCars: { tripId: string; carId: string; position: CarPosition }[];
  assignments: { tripId: string; carId: string; userId: string; status: AssignmentStatus }[];
  committedOnly?: boolean;
}): string[] {
  const carIds = params.tripCars
    .filter((c) => c.tripId === params.tripId && c.position === params.position)
    .map((c) => c.carId);
  const seats = params.assignments.filter((a) => {
    if (a.tripId !== params.tripId || !carIds.includes(a.carId)) return false;
    return params.committedOnly ? assignmentCommittedToSeat(a.status) : assignmentOccupiesSeat(a.status);
  });
  return occupyingCrewIds(seats);
}

/** Same pair on the neighbour leg, in either lead or rear — swapping cars still stays out. */
function pairContinuesOnTrip(params: {
  tripId: string;
  here: string[];
  tripCars: { tripId: string; carId: string; position: CarPosition }[];
  assignments: { tripId: string; carId: string; userId: string; status: AssignmentStatus }[];
}): boolean {
  if (params.here.length === 0) return false;
  return [CarPosition.Lead, CarPosition.Rear].some((position) =>
    sameOccupyingCrew(
      params.here,
      crewOnCarPosition({
        tripId: params.tripId,
        position,
        tripCars: params.tripCars,
        assignments: params.assignments,
        committedOnly: true,
      }),
    ),
  );
}

function neighbourTrip(
  trip: { id: string; shiftId?: string | null; leg: number },
  shiftTrips: { id: string; shiftId?: string | null; leg: number }[],
  direction: "prev" | "next",
) {
  if (!trip.shiftId) return null;
  const neighbours = shiftTrips.filter(
    (t) => t.shiftId === trip.shiftId && t.id !== trip.id && (direction === "next" ? t.leg > trip.leg : t.leg < trip.leg),
  );
  if (neighbours.length === 0) return null;
  return neighbours.reduce((best, t) => {
    if (direction === "next") return t.leg < best.leg ? t : best;
    return t.leg > best.leg ? t : best;
  });
}

/**
 * Layout for everyone in this car. The pair moves together: same committed
 * pair on the next sequential leg (leg + 1), lead or rear → both stay out
 * (Finish task). Swapping lead/rear does not send them home. If either partner
 * is missing from that next leg, or that leg is skipped → both reports go back
 * to base. Same committed pair on the previous sequential leg → start at PUP;
 * otherwise on the way. Live and unsent reports use this.
 */
export function carTransitLayout(params: {
  tripId: string;
  userId: string;
  carPosition: CarPosition;
  shiftTrips: { id: string; shiftId?: string | null; leg: number }[];
  tripCars: { tripId: string; carId: string; position: CarPosition }[];
  assignments: { tripId: string; carId: string; userId: string; status: AssignmentStatus }[];
}): CarTransitLayout {
  const trip = params.shiftTrips.find((t) => t.id === params.tripId);
  if (!trip) return { firstMovement: true, includeHomeBase: true };
  const here = crewOnCarPosition({
    tripId: trip.id,
    position: params.carPosition,
    tripCars: params.tripCars,
    assignments: params.assignments,
  });
  const prev = neighbourTrip(trip, params.shiftTrips, "prev");
  const next = neighbourTrip(trip, params.shiftTrips, "next");
  const prevIsSequential = Boolean(prev && prev.leg === trip.leg - 1);
  const nextIsSequential = Boolean(next && next.leg === trip.leg + 1);
  const fromPrev =
    prevIsSequential &&
    pairContinuesOnTrip({
      tripId: prev!.id,
      here,
      tripCars: params.tripCars,
      assignments: params.assignments,
    });
  const ontoNext =
    nextIsSequential &&
    pairContinuesOnTrip({
      tripId: next!.id,
      here,
      tripCars: params.tripCars,
      assignments: params.assignments,
    });
  return {
    firstMovement: !fromPrev,
    includeHomeBase: !ontoNext,
  };
}

/**
 * A shift is one continuous duty away from home: Leg 1 → Leg 2 → Leg 3…
 * Each leg is its own trip (own reference, date, route, crew). Crew can change
 * between legs. Admin still creates trips; “next leg” only links them.
 * Field may accept later legs early. Start waits until the previous leg is completed
 * (`shiftLegReadyToStart` in trip.ts).
 */
import { Actor, isAdmin } from "./roles";
import { Assignment, assignmentOccupiesSeat, formatJobDate, TripStatus } from "./trip";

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

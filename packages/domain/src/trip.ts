/**
 * RARIRO OPS — trips, cars, assignments
 *
 * A trip is one movement on a shift (own reference, date, route). Legs on the
 * same shift are Leg 1, Leg 2, … Unique pair is still (reference, leg).
 *
 * Cars: min 1, max 2. Each car has a driver and a passenger.
 * Two cars => Lead + Rear. One car => Rear only (never Lead).
 *
 * A field user may be assigned to several trips and may accept all of them.
 * Accepted but not started is Pending. Started by the field user is Live.
 * Only one Live assignment at a time. Everyone occupying a seat on the trip
 * (lead and rear) must accept before anyone can start. When someone starts,
 * their accepted crewmate in the same car is pulled Live (unless that person
 * is already Live on another trip). Accepting while the crewmate is already
 * Live also goes Live, but only if the rest of the trip has already accepted.
 *
 * Admin may retract a seat that is not Live. A Live trip is dropped only when
 * the field user forfeits. After forfeit they may start the next Pending trip.
 *
 * After the report is sent for review, the field user marks the job Complete.
 * Completing or forfeiting also ends the live crewmate in the same car.
 * That frees them to start the next pending trip. A returned invoice on a
 * completed job is backlog work — they do not go Live again for that trip.
 *
 * Admin closed-history: every occupied seat has at least accepted (accepted, live, or completed).
 * Closing as history completes every accepted or live seat so the trip leaves Live
 * and shows on Past jobs. Deleting a trip removes it from field accounts entirely
 * (including Live) and does not keep it on Past jobs.
 */

import { AccountRole, Actor, TripRole, isAdmin, isFieldAccount } from "./roles";

export const CarPosition = {
  Lead: "lead",
  Rear: "rear",
} as const;

export type CarPosition = (typeof CarPosition)[keyof typeof CarPosition];

export const TripStatus = {
  Draft: "draft",
  Open: "open",
  Closed: "closed",
} as const;

export type TripStatus = (typeof TripStatus)[keyof typeof TripStatus];

export const AssignmentStatus = {
  PendingAccept: "pending_accept",
  Accepted: "accepted",
  Live: "live",
  Completed: "completed",
  Forfeited: "forfeited",
  Released: "released",
} as const;

export type AssignmentStatus = (typeof AssignmentStatus)[keyof typeof AssignmentStatus];

export type TripCar = {
  id: string;
  position: CarPosition;
  vehicleLabel: string | null;
};

export type Trip = {
  id: string;
  reference: string;
  leg: number;
  jobDate: string | null;
  route: string | null;
  status: TripStatus;
  cars: TripCar[];
  /** Legs that belong together as one duty away from home. */
  shiftId?: string | null;
};

export const LiveOrigin = {
  Self: "self",
  Crew: "crew",
} as const;

export type LiveOrigin = (typeof LiveOrigin)[keyof typeof LiveOrigin];

export type Assignment = {
  id: string;
  tripId: string;
  carId: string;
  userId: string;
  tripRole: TripRole;
  status: AssignmentStatus;
  liveOrigin?: LiveOrigin | null;
};

/** Holds the seat: waiting to accept, queued after accept, or currently live. */
export function assignmentOccupiesSeat(status: AssignmentStatus): boolean {
  return (
    status === AssignmentStatus.PendingAccept ||
    status === AssignmentStatus.Accepted ||
    status === AssignmentStatus.Live ||
    status === AssignmentStatus.Completed
  );
}

/** Confirmed on that leg for transit layout (skip a pending middle leg = go home). */
export function assignmentCommittedToSeat(status: AssignmentStatus): boolean {
  return (
    status === AssignmentStatus.Accepted ||
    status === AssignmentStatus.Live ||
    status === AssignmentStatus.Completed
  );
}

/** Job date YYYY-MM-DD for lists. Missing dates sort last. */
export function compareJobDate(a: string | null | undefined, b: string | null | undefined): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.slice(0, 10).localeCompare(b.slice(0, 10));
}

/** History and lists: job date, then 1st leg before 2nd on the same day. */
export function compareJobThenLeg(
  a: { jobDate?: string | null; leg?: number | null },
  b: { jobDate?: string | null; leg?: number | null },
): number {
  const byDate = compareJobDate(a.jobDate ?? null, b.jobDate ?? null);
  if (byDate !== 0) return byDate;
  return (a.leg ?? 0) - (b.leg ?? 0);
}

/** One shift: Leg 1, then Leg 2, … even if a later leg has an earlier job date. */
export function compareShiftLegOrder(
  a: { jobDate?: string | null; leg?: number | null },
  b: { jobDate?: string | null; leg?: number | null },
): number {
  const byLeg = (a.leg ?? 0) - (b.leg ?? 0);
  if (byLeg !== 0) return byLeg;
  return compareJobDate(a.jobDate ?? null, b.jobDate ?? null);
}

/** History: newest job date first; same day still 1st leg then 2nd. */
export function compareHistoryNewestFirst(
  a: { jobDate?: string | null; leg?: number | null },
  b: { jobDate?: string | null; leg?: number | null },
): number {
  const byDate = compareJobDate(b.jobDate ?? null, a.jobDate ?? null);
  if (byDate !== 0) return byDate;
  return (a.leg ?? 0) - (b.leg ?? 0);
}

export function formatJobDate(iso: string | null | undefined): string {
  if (!iso) return "No date";
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
}

/** One status for the car: both must accept, then Live, then completed. */
export function carJobStatus(
  seats: Pick<Assignment, "status">[],
): AssignmentStatus | "empty" {
  const occ = occupying(seats);
  if (occ.length === 0) return "empty";
  if (occ.some((a) => a.status === AssignmentStatus.Live)) return AssignmentStatus.Live;
  if (occ.some((a) => a.status === AssignmentStatus.PendingAccept)) return AssignmentStatus.PendingAccept;
  if (occ.every((a) => a.status === AssignmentStatus.Completed)) return AssignmentStatus.Completed;
  if (occ.every((a) => a.status === AssignmentStatus.Accepted || a.status === AssignmentStatus.Completed)) {
    return occ.some((a) => a.status === AssignmentStatus.Accepted) ? AssignmentStatus.Accepted : AssignmentStatus.Completed;
  }
  return occ[0].status;
}

export function validateTripCars(cars: Pick<TripCar, "position">[]): { ok: true } | { ok: false; reason: string } {
  if (cars.length < 1 || cars.length > 2) {
    return { ok: false, reason: "A trip must have one or two cars." };
  }
  const leads = cars.filter((c) => c.position === CarPosition.Lead).length;
  const rears = cars.filter((c) => c.position === CarPosition.Rear).length;
  if (cars.length === 1) {
    if (cars[0].position !== CarPosition.Rear) {
      return { ok: false, reason: "A one-car trip is always the rear car." };
    }
    return { ok: true };
  }
  if (leads !== 1 || rears !== 1) {
    return { ok: false, reason: "A two-car trip must have one lead car and one rear car." };
  }
  return { ok: true };
}

export function defaultCarPosition(carCount: 1 | 2): CarPosition[] {
  return carCount === 1 ? [CarPosition.Rear] : [CarPosition.Lead, CarPosition.Rear];
}

export function carTitlesOnReport(cars: Pick<TripCar, "position">[]): CarPosition[] {
  const ordered: CarPosition[] = [];
  if (cars.some((c) => c.position === CarPosition.Lead)) ordered.push(CarPosition.Lead);
  if (cars.some((c) => c.position === CarPosition.Rear)) ordered.push(CarPosition.Rear);
  return ordered;
}

function occupying(assignments: Pick<Assignment, "status">[]) {
  return assignments.filter((a) => assignmentOccupiesSeat(a.status));
}

export function crewFullyAccepted(assignments: Pick<Assignment, "status">[]): boolean {
  const crew = occupying(assignments);
  if (crew.length === 0) return false;
  return crew.every(
    (a) =>
      a.status === AssignmentStatus.Accepted ||
      a.status === AssignmentStatus.Live ||
      a.status === AssignmentStatus.Completed,
  );
}

export function crewFullyCompleted(assignments: Pick<Assignment, "status">[]): boolean {
  const crew = occupying(assignments);
  if (crew.length === 0) return false;
  return crew.every((a) => a.status === AssignmentStatus.Completed);
}

export function isClosedHistoryTrip(trip: Pick<Trip, "status">, assignments: Pick<Assignment, "status">[]): boolean {
  return trip.status === TripStatus.Closed && crewFullyCompleted(assignments);
}

export function canCloseTripAsHistory(assignments: Pick<Assignment, "status">[]): { ok: true } | { ok: false; reason: string } {
  if (!crewFullyAccepted(assignments)) {
    return { ok: false, reason: "Every driver and passenger still on the trip must accept before it can be closed as history." };
  }
  return { ok: true };
}

/** Close as history ends the job for everyone still occupying a seat. */
export function assignmentStatusAfterCloseAsHistory(status: AssignmentStatus): AssignmentStatus {
  if (status === AssignmentStatus.Live || status === AssignmentStatus.Accepted) {
    return AssignmentStatus.Completed;
  }
  return status;
}

export function crewAfterCloseAsHistory<T extends { status: AssignmentStatus }>(assignments: T[]): T[] {
  return assignments.map((a) => ({ ...a, status: assignmentStatusAfterCloseAsHistory(a.status) }));
}

/** Past jobs on the phone: completed or forfeited seats. Deleted trips are gone, so they never match this. */
export const PAST_JOB_ASSIGNMENT_STATUSES = [AssignmentStatus.Completed, AssignmentStatus.Forfeited] as const;

export function isPastJobAssignmentStatus(status: AssignmentStatus): boolean {
  return (PAST_JOB_ASSIGNMENT_STATUSES as readonly AssignmentStatus[]).includes(status);
}

export function canDiscardIncompleteTrip(assignments: Pick<Assignment, "status">[]): { ok: true } | { ok: false; reason: string } {
  if (assignments.some((a) => a.status === AssignmentStatus.Live || a.status === AssignmentStatus.Completed)) {
    return { ok: false, reason: "Someone has already started or completed this trip. It cannot be discarded." };
  }
  if (canCloseTripAsHistory(assignments).ok) {
    return { ok: false, reason: "This trip was fully accepted. Close it as history instead of discarding." };
  }
  return { ok: true };
}

export function hasLiveAssignment(
  userId: string,
  assignments: Assignment[],
  tripsById: Record<string, Pick<Trip, "status">>,
): boolean {
  return assignments.some((a) => {
    if (a.userId !== userId || a.status !== AssignmentStatus.Live) return false;
    const trip = tripsById[a.tripId];
    return !trip || trip.status !== TripStatus.Closed;
  });
}

export function canAssignUserToTrip(params: {
  actor: Actor;
  userId: string;
  userAccountRole: AccountRole;
  trip: Trip;
  seat: { carId: string; tripRole: TripRole };
  existing: Assignment[];
}): { ok: true } | { ok: false; reason: string } {
  if (!isAdmin(params.actor.accountRole)) {
    return { ok: false, reason: "Only an admin can assign trips." };
  }
  if (!isFieldAccount(params.userAccountRole)) {
    return { ok: false, reason: "Only field users can be assigned to trips." };
  }
  if (params.trip.status === TripStatus.Closed) {
    return { ok: false, reason: "Cannot assign to a closed trip." };
  }
  const carsOk = validateTripCars(params.trip.cars);
  if (!carsOk.ok) return carsOk;
  const car = params.trip.cars.find((c) => c.id === params.seat.carId);
  if (!car) return { ok: false, reason: "Unknown car on this trip." };
  const seatTaken = params.existing.some(
    (a) =>
      a.tripId === params.trip.id &&
      a.carId === params.seat.carId &&
      a.tripRole === params.seat.tripRole &&
      assignmentOccupiesSeat(a.status),
  );
  if (seatTaken) {
    return { ok: false, reason: "That driver or passenger seat is already filled." };
  }
  const alreadyOnTrip = params.existing.some(
    (a) => a.tripId === params.trip.id && a.userId === params.userId && assignmentOccupiesSeat(a.status),
  );
  if (alreadyOnTrip) {
    return { ok: false, reason: "This person is already on this trip." };
  }
  return { ok: true };
}

export function canAcceptAssignment(actor: Actor, assignment: Assignment): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) {
    return { ok: false, reason: "Only the assigned person can accept this trip." };
  }
  if (assignment.status !== AssignmentStatus.PendingAccept) {
    return { ok: false, reason: "This assignment cannot be accepted in its current status." };
  }
  return { ok: true };
}

export function canStartAssignment(
  actor: Actor,
  assignment: Assignment,
  all: Assignment[],
  tripsById: Record<string, Pick<Trip, "status" | "shiftId" | "leg">>,
): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) {
    return { ok: false, reason: "Only the assigned person can start this trip." };
  }
  if (assignment.status !== AssignmentStatus.Accepted) {
    return { ok: false, reason: "Accept the trip before starting it." };
  }
  const trip = tripsById[assignment.tripId];
  if (trip?.status === TripStatus.Closed) {
    return { ok: false, reason: "This trip is closed." };
  }
  if (hasLiveAssignment(actor.id, all, tripsById)) {
    return { ok: false, reason: "Finish or forfeit your live trip before starting another." };
  }
  if (!tripCrewReadyToStart(assignment.tripId, all)) {
    return { ok: false, reason: "Everyone on this trip must accept before anyone can start." };
  }
  if (
    !shiftLegReadyToStart(
      { id: assignment.tripId, shiftId: trip?.shiftId, leg: trip?.leg ?? 1 },
      Object.entries(tripsById).map(([id, t]) => ({ id, shiftId: t.shiftId, leg: t.leg ?? 1 })),
      all,
    )
  ) {
    return { ok: false, reason: "Complete the previous leg before starting this one." };
  }
  return { ok: true };
}

/** Occupying seats on this trip are all Completed — earlier legs must reach this before the next can start. */
export function occupyingSeatsCompleted(
  tripId: string,
  assignments: Pick<Assignment, "tripId" | "status">[],
): boolean {
  const onTrip = assignments.filter((a) => a.tripId === tripId);
  const seats = occupying(onTrip);
  if (seats.length === 0) {
    return onTrip.length > 0 && onTrip.every((a) => !assignmentOccupiesSeat(a.status));
  }
  return seats.every((a) => a.status === AssignmentStatus.Completed);
}

/**
 * Leg 1 can start as soon as the crew has accepted.
 * Leg 2+ on the same shift waits until every earlier leg is completed.
 * Accepting the next leg early is fine; Start is not.
 */
export function shiftLegReadyToStart(
  trip: Pick<Trip, "id" | "shiftId" | "leg">,
  shiftTrips: Pick<Trip, "id" | "shiftId" | "leg">[],
  assignments: Pick<Assignment, "tripId" | "status">[],
): boolean {
  const shiftId = trip.shiftId ?? null;
  const earlier = shiftTrips.filter((t) => {
    if (t.id === trip.id) return false;
    if (!shiftId) return false;
    return t.shiftId === shiftId && t.leg < trip.leg;
  });
  if (shiftId && trip.leg > 1 && earlier.length === 0) return false;
  return earlier.every((t) => occupyingSeatsCompleted(t.id, assignments));
}

/** Lead and rear (every occupying seat) must accept before the trip can go Live. */
export function tripCrewReadyToStart(
  tripId: string,
  all: Pick<Assignment, "tripId" | "status">[],
): boolean {
  const onTrip = all.filter((a) => a.tripId === tripId && assignmentOccupiesSeat(a.status));
  if (onTrip.length === 0) return false;
  return onTrip.every((a) => a.status !== AssignmentStatus.PendingAccept);
}

/** Delete wipes the trip from every account, including Live. It does not become Past jobs. */
export function canAdminDeleteTrip(_assignments: Pick<Assignment, "status">[]): { ok: true } {
  return { ok: true };
}

export function canForfeitAssignment(actor: Actor, assignment: Assignment): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) {
    return { ok: false, reason: "Only the assigned person can forfeit this trip." };
  }
  if (assignment.status !== AssignmentStatus.Live) {
    return { ok: false, reason: "Only a live trip can be forfeited." };
  }
  return { ok: true };
}

/** Anyone Live on the trip may complete; that ends the whole trip. Unsent reports move to backlog. */
export function canCompleteAssignment(
  actor: Actor,
  assignment: Assignment,
  _invoiceStatus?: string | null,
): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) {
    return { ok: false, reason: "Only the assigned person can complete this job." };
  }
  if (assignment.status !== AssignmentStatus.Live) {
    return { ok: false, reason: "Start the trip before marking it complete." };
  }
  return { ok: true };
}

export function canRetractAssignment(actor: Actor, assignment: Assignment): { ok: true } | { ok: false; reason: string } {
  if (!isAdmin(actor.accountRole)) {
    return { ok: false, reason: "Only an admin can retract an assignment." };
  }
  if (assignment.status === AssignmentStatus.Live) {
    return { ok: false, reason: "A live trip cannot be retracted. The field user must forfeit it." };
  }
  if (assignment.status === AssignmentStatus.Completed) {
    return { ok: false, reason: "A completed job cannot be retracted." };
  }
  if (assignment.status !== AssignmentStatus.PendingAccept && assignment.status !== AssignmentStatus.Accepted) {
    return { ok: false, reason: "This assignment cannot be retracted." };
  }
  return { ok: true };
}

export function canFileInvoiceOnTrip(actor: Actor, assignment: Assignment | undefined): boolean {
  if (!assignment) return false;
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) return false;
  return (
    assignment.status === AssignmentStatus.Live ||
    assignment.status === AssignmentStatus.Completed ||
    assignment.status === AssignmentStatus.Forfeited
  );
}

export function counterpartOnCar(assignment: Assignment, all: Assignment[]): Assignment | undefined {
  return all.find(
    (a) =>
      a.tripId === assignment.tripId &&
      a.carId === assignment.carId &&
      a.id !== assignment.id &&
      assignmentOccupiesSeat(a.status),
  );
}

/** Same trip, already accepted, not Live elsewhere — pulled when anyone starts. */
export function canPullCounterpartLive(
  starter: Pick<Assignment, "status" | "tripId" | "id">,
  counterpart: Pick<Assignment, "status" | "tripId" | "id">,
  counterpartHasLiveElsewhere: boolean,
): boolean {
  if (starter.status !== AssignmentStatus.Live) return false;
  if (starter.id === counterpart.id) return false;
  if (starter.tripId !== counterpart.tripId) return false;
  if (counterpart.status !== AssignmentStatus.Accepted) return false;
  if (counterpartHasLiveElsewhere) return false;
  return true;
}

/** Just accepted: go Live immediately if anyone on this trip is already Live. */
export function shouldGoLiveOnAccept(
  assignment: Pick<Assignment, "tripId" | "id">,
  counterpart: Pick<Assignment, "status" | "tripId" | "id"> | undefined,
  hasLiveElsewhere: boolean,
): boolean {
  if (hasLiveElsewhere || !counterpart) return false;
  if (counterpart.id === assignment.id) return false;
  if (counterpart.tripId !== assignment.tripId) return false;
  return counterpart.status === AssignmentStatus.Live;
}

/**
 * Complete ends every Live seat on the trip.
 * Forfeit is personal — the other car (and the rest of this car) stay Live.
 */
export function canPullCounterpartEnd(
  actor: Pick<Assignment, "status" | "tripId" | "id">,
  counterpart: Pick<Assignment, "status" | "tripId" | "id">,
  ending: typeof AssignmentStatus.Completed | typeof AssignmentStatus.Forfeited,
): boolean {
  if (ending === AssignmentStatus.Forfeited) return false;
  if (actor.status !== ending) return false;
  if (actor.id === counterpart.id) return false;
  if (actor.tripId !== counterpart.tripId) return false;
  return counterpart.status === AssignmentStatus.Live;
}

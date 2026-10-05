/**
 * RARIRO OPS — trips, cars, assignments
 *
 * A trip is the admin draft. The customer/INTL reference can be reused on a
 * later leg of the same job (unique pair is reference + leg, not reference alone).
 *
 * Cars: min 1, max 2. Each car has a driver and a passenger.
 * Two cars => Lead + Rear. One car => Rear only (never Lead).
 *
 * Assignments: admin allocates a named field user into a seat. That user must
 * accept before they can file an invoice. One active assignment per person
 * (pending accept or accepted on an open trip). Next-leg trips can be created
 * in advance but the same person cannot be assigned until the current trip is
 * no longer active. Queued "up next" seats are a later extra.
 *
 * Admin closed-history: only trips where every assigned driver and passenger
 * has accepted. Closed without full accept is not kept as history.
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
  Released: "released",
} as const;

export type AssignmentStatus = (typeof AssignmentStatus)[keyof typeof AssignmentStatus];

export type TripCar = {
  id: string;
  position: CarPosition;
  /** Job vehicle for this seat pair (odometer lives on invoice events). */
  vehicleLabel: string | null;
};

export type Trip = {
  id: string;
  /** Unique per trip, e.g. "A22040 // INTL-408" or "A22038 // INTL-379 2nd Leg". */
  reference: string;
  /** Allocated by admin. Shown first on the user's current-trip profile. */
  leg: number;
  jobDate: string | null;
  route: string | null;
  status: TripStatus;
  cars: TripCar[];
};

export type Assignment = {
  id: string;
  tripId: string;
  carId: string;
  userId: string;
  tripRole: TripRole;
  status: AssignmentStatus;
};

export function isAssignmentActive(assignment: Pick<Assignment, "status">, trip: Pick<Trip, "status">): boolean {
  if (trip.status === TripStatus.Closed) return false;
  if (assignment.status === AssignmentStatus.Released) return false;
  return (
    assignment.status === AssignmentStatus.PendingAccept || assignment.status === AssignmentStatus.Accepted
  );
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

/** Transit report titles: lead block omitted when the trip has a single rear car. */
export function carTitlesOnReport(cars: Pick<TripCar, "position">[]): CarPosition[] {
  const ordered: CarPosition[] = [];
  if (cars.some((c) => c.position === CarPosition.Lead)) ordered.push(CarPosition.Lead);
  if (cars.some((c) => c.position === CarPosition.Rear)) ordered.push(CarPosition.Rear);
  return ordered;
}

export function crewFullyAccepted(assignments: Pick<Assignment, "status">[]): boolean {
  if (assignments.length === 0) return false;
  return assignments.every((a) => a.status === AssignmentStatus.Accepted);
}

/** Closed trips the admin keeps on the board as completed work. */
export function isClosedHistoryTrip(trip: Pick<Trip, "status">, assignments: Pick<Assignment, "status">[]): boolean {
  return trip.status === TripStatus.Closed && crewFullyAccepted(assignments);
}

export function canCloseTripAsHistory(assignments: Pick<Assignment, "status">[]): { ok: true } | { ok: false; reason: string } {
  if (!crewFullyAccepted(assignments)) {
    return { ok: false, reason: "Every driver and passenger on the trip must accept before it can be closed as history." };
  }
  return { ok: true };
}

export function hasActiveAssignment(
  userId: string,
  assignments: Assignment[],
  tripsById: Record<string, Pick<Trip, "status">>,
): boolean {
  return assignments.some((a) => {
    if (a.userId !== userId) return false;
    const trip = tripsById[a.tripId];
    if (!trip) return false;
    return isAssignmentActive(a, trip);
  });
}

export function canAssignUserToTrip(params: {
  actor: Actor;
  userId: string;
  userAccountRole: AccountRole;
  trip: Trip;
  seat: { carId: string; tripRole: TripRole };
  existing: Assignment[];
  tripsById: Record<string, Pick<Trip, "status">>;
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
  if (hasActiveAssignment(params.userId, params.existing, params.tripsById)) {
    return { ok: false, reason: "A person cannot be assigned two trips at once." };
  }
  const seatTaken = params.existing.some(
    (a) =>
      a.tripId === params.trip.id &&
      a.carId === params.seat.carId &&
      a.tripRole === params.seat.tripRole &&
      a.status !== AssignmentStatus.Released,
  );
  if (seatTaken) {
    return { ok: false, reason: "That driver or passenger seat is already filled." };
  }
  const alreadyOnTrip = params.existing.some(
    (a) => a.tripId === params.trip.id && a.userId === params.userId && a.status !== AssignmentStatus.Released,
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

export function canFileInvoiceOnTrip(actor: Actor, assignment: Assignment | undefined): boolean {
  if (!assignment) return false;
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) return false;
  return assignment.status === AssignmentStatus.Accepted;
}

export function counterpartOnCar(
  assignment: Assignment,
  all: Assignment[],
): Assignment | undefined {
  return all.find(
    (a) =>
      a.tripId === assignment.tripId &&
      a.carId === assignment.carId &&
      a.id !== assignment.id &&
      a.status !== AssignmentStatus.Released,
  );
}

/**
 * RARIRO OPS — trips, cars, assignments
 *
 * A trip is the admin job. The customer/INTL reference can be reused on a
 * later leg (unique pair is reference + leg).
 *
 * Cars: min 1, max 2. Each car has a driver and a passenger.
 * Two cars => Lead + Rear. One car => Rear only (never Lead).
 *
 * A field user may be assigned to several trips and may accept all of them.
 * Accepted but not started is Pending. Started by the field user is Live.
 * Only one Live assignment at a time. Pending never becomes Live by itself.
 *
 * Admin may retract a seat that is not Live. A Live trip is dropped only when
 * the field user forfeits. After forfeit they may start the next Pending trip.
 *
 * After the report is sent for review, the field user marks the job Complete.
 * That frees them to start the next pending trip. A returned invoice on a
 * completed job is backlog work — they do not go Live again for that trip.
 *
 * Admin closed-history: every occupied seat has at least accepted (accepted, live, or completed).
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
};

export type Assignment = {
  id: string;
  tripId: string;
  carId: string;
  userId: string;
  tripRole: TripRole;
  status: AssignmentStatus;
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

/** Job date YYYY-MM-DD for lists. Missing dates sort last. */
export function compareJobDate(a: string | null | undefined, b: string | null | undefined): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.slice(0, 10).localeCompare(b.slice(0, 10));
}

export function formatJobDate(iso: string | null | undefined): string {
  if (!iso) return "No date";
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
}

export function assignmentWorkLabel(status: AssignmentStatus): string {
  switch (status) {
    case AssignmentStatus.PendingAccept:
      return "Awaiting accept";
    case AssignmentStatus.Accepted:
      return "Pending";
    case AssignmentStatus.Live:
      return "Live";
    case AssignmentStatus.Completed:
      return "Completed";
    case AssignmentStatus.Forfeited:
      return "Forfeited";
    case AssignmentStatus.Released:
      return "Retracted";
    default:
      return status;
  }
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

export function isClosedHistoryTrip(trip: Pick<Trip, "status">, assignments: Pick<Assignment, "status">[]): boolean {
  return trip.status === TripStatus.Closed && crewFullyAccepted(assignments);
}

export function canCloseTripAsHistory(assignments: Pick<Assignment, "status">[]): { ok: true } | { ok: false; reason: string } {
  if (!crewFullyAccepted(assignments)) {
    return { ok: false, reason: "Every driver and passenger still on the trip must accept before it can be closed as history." };
  }
  return { ok: true };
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
  tripsById: Record<string, Pick<Trip, "status">>,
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

/** Job complete after the transit report has been sent (in review or accepted). */
export function canCompleteAssignment(
  actor: Actor,
  assignment: Assignment,
  invoiceStatus: string | null,
): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || actor.id !== assignment.userId) {
    return { ok: false, reason: "Only the assigned person can complete this job." };
  }
  if (assignment.status !== AssignmentStatus.Live) {
    return { ok: false, reason: "Start the trip before marking it complete." };
  }
  if (invoiceStatus !== "in_review" && invoiceStatus !== "accepted") {
    return { ok: false, reason: "Send the transit report for review before completing the job." };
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
  return assignment.status === AssignmentStatus.Live;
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

import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  TripRole,
  TripStatus,
  canAcceptAssignment,
  canAssignUserToTrip,
  canCloseTripAsHistory,
  carTitlesOnReport,
  crewFullyAccepted,
  defaultCarPosition,
  hasActiveAssignment,
  isClosedHistoryTrip,
  validateTripCars,
  type Assignment,
  type Trip,
} from "../src";

const admin = { id: "admin-1", accountRole: AccountRole.Admin };
const field = { id: "user-1", accountRole: AccountRole.Field };

const twoCarTrip: Trip = {
  id: "trip-1",
  reference: "A22040 // INTL-408",
  leg: 1,
  jobDate: "2026-09-25",
  route: "Folkestone to Hounslow",
  status: TripStatus.Open,
  cars: [
    { id: "lead", position: CarPosition.Lead, vehicleLabel: "Lead" },
    { id: "rear", position: CarPosition.Rear, vehicleLabel: "Rear" },
  ],
};

function assignParams(overrides: Record<string, unknown> = {}) {
  return {
    actor: admin,
    userId: "user-1",
    userAccountRole: AccountRole.Field,
    trip: twoCarTrip,
    seat: { carId: "rear", tripRole: TripRole.Driver },
    existing: [] as Assignment[],
    tripsById: { "trip-1": twoCarTrip },
    ...overrides,
  };
}

describe("cars", () => {
  it("forces a single car to be rear", () => {
    expect(validateTripCars([{ position: CarPosition.Rear }]).ok).toBe(true);
    expect(validateTripCars([{ position: CarPosition.Lead }]).ok).toBe(false);
    expect(defaultCarPosition(1)).toEqual([CarPosition.Rear]);
    expect(carTitlesOnReport([{ position: CarPosition.Rear }])).toEqual([CarPosition.Rear]);
  });

  it("requires lead and rear when there are two cars", () => {
    expect(
      validateTripCars([{ position: CarPosition.Lead }, { position: CarPosition.Rear }]).ok,
    ).toBe(true);
    expect(
      validateTripCars([{ position: CarPosition.Lead }, { position: CarPosition.Lead }]).ok,
    ).toBe(false);
    expect(carTitlesOnReport(twoCarTrip.cars)).toEqual([CarPosition.Lead, CarPosition.Rear]);
  });
});

describe("assignments", () => {
  it("lets an admin assign a field user to an open seat", () => {
    expect(canAssignUserToTrip(assignParams()).ok).toBe(true);
  });

  it("blocks a second live trip for the same person", () => {
    const live: Assignment = {
      id: "a1",
      tripId: "trip-1",
      carId: "rear",
      userId: "user-1",
      tripRole: TripRole.Driver,
      status: AssignmentStatus.Accepted,
    };
    const trip2: Trip = { ...twoCarTrip, id: "trip-2", reference: "A22038 // INTL-379 2nd Leg", leg: 2 };
    const result = canAssignUserToTrip(
      assignParams({
        trip: trip2,
        seat: { carId: "rear", tripRole: TripRole.Driver },
        existing: [live],
        tripsById: { "trip-1": twoCarTrip, "trip-2": trip2 },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/two trips at once/i);
  });

  it("allows a new assignment after the previous trip is closed", () => {
    const released: Assignment = {
      id: "a1",
      tripId: "trip-1",
      carId: "rear",
      userId: "user-1",
      tripRole: TripRole.Driver,
      status: AssignmentStatus.Accepted,
    };
    const closed = { ...twoCarTrip, status: TripStatus.Closed };
    const trip2: Trip = { ...twoCarTrip, id: "trip-2", reference: "LEG-2", leg: 2, status: TripStatus.Open };
    expect(
      hasActiveAssignment("user-1", [released], { "trip-1": closed }),
    ).toBe(false);
    expect(
      canAssignUserToTrip(
        assignParams({
          trip: trip2,
          existing: [released],
          tripsById: { "trip-1": closed, "trip-2": trip2 },
        }),
      ).ok,
    ).toBe(true);
  });

  it("only the assigned field user can accept", () => {
    const pending: Assignment = {
      id: "a1",
      tripId: "trip-1",
      carId: "rear",
      userId: "user-1",
      tripRole: TripRole.Passenger,
      status: AssignmentStatus.PendingAccept,
    };
    expect(canAcceptAssignment(field, pending).ok).toBe(true);
    expect(canAcceptAssignment(admin, pending).ok).toBe(false);
    expect(canAcceptAssignment({ id: "user-2", accountRole: AccountRole.Field }, pending).ok).toBe(false);
  });
});

describe("closed history", () => {
  it("only counts a closed trip as history when every seat has accepted", () => {
    const pending = { status: AssignmentStatus.PendingAccept };
    const accepted = { status: AssignmentStatus.Accepted };
    expect(crewFullyAccepted([])).toBe(false);
    expect(crewFullyAccepted([accepted, pending])).toBe(false);
    expect(crewFullyAccepted([accepted, accepted])).toBe(true);
    expect(canCloseTripAsHistory([accepted, pending]).ok).toBe(false);
    expect(canCloseTripAsHistory([accepted, accepted]).ok).toBe(true);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, [accepted, accepted])).toBe(true);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, [accepted, pending])).toBe(false);
  });
});

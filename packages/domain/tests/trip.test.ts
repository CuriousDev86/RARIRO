import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  TripRole,
  TripStatus,
  compareJobDate,
  formatJobDate,
  canAcceptAssignment,
  canAssignUserToTrip,
  canCloseTripAsHistory,
  canDiscardIncompleteTrip,
  canFileInvoiceOnTrip,
  canCompleteAssignment,
  canForfeitAssignment,
  canRetractAssignment,
  canStartAssignment,
  carTitlesOnReport,
  crewFullyAccepted,
  defaultCarPosition,
  hasLiveAssignment,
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

function seat(overrides: Partial<Assignment> = {}): Assignment {
  return {
    id: "a1",
    tripId: "trip-1",
    carId: "rear",
    userId: "user-1",
    tripRole: TripRole.Driver,
    status: AssignmentStatus.PendingAccept,
    ...overrides,
  };
}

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

describe("job dates", () => {
  it("sorts soonest first and puts missing dates last", () => {
    expect(formatJobDate("2026-10-09")).toBe("09/10/2026");
    expect(compareJobDate("2026-10-01", "2026-10-09")).toBeLessThan(0);
    expect(compareJobDate(null, "2026-10-09")).toBeGreaterThan(0);
  });
});

describe("cars", () => {
  it("forces a single car to be rear", () => {
    expect(validateTripCars([{ position: CarPosition.Rear }]).ok).toBe(true);
    expect(validateTripCars([{ position: CarPosition.Lead }]).ok).toBe(false);
    expect(defaultCarPosition(1)).toEqual([CarPosition.Rear]);
    expect(carTitlesOnReport([{ position: CarPosition.Rear }])).toEqual([CarPosition.Rear]);
  });

  it("requires lead and rear when there are two cars", () => {
    expect(validateTripCars([{ position: CarPosition.Lead }, { position: CarPosition.Rear }]).ok).toBe(true);
    expect(validateTripCars([{ position: CarPosition.Lead }, { position: CarPosition.Lead }]).ok).toBe(false);
    expect(carTitlesOnReport(twoCarTrip.cars)).toEqual([CarPosition.Lead, CarPosition.Rear]);
  });
});

describe("assignments", () => {
  it("lets an admin assign a field user to an open seat", () => {
    expect(canAssignUserToTrip(assignParams()).ok).toBe(true);
  });

  it("allows a second assignment while another trip is still pending or live", () => {
    const queued = seat({ status: AssignmentStatus.Accepted });
    const trip2: Trip = { ...twoCarTrip, id: "trip-2", reference: "INTL-379", leg: 2 };
    expect(
      canAssignUserToTrip(
        assignParams({
          trip: trip2,
          existing: [queued],
          tripsById: { "trip-1": twoCarTrip, "trip-2": trip2 },
        }),
      ).ok,
    ).toBe(true);
    expect(
      canAssignUserToTrip(
        assignParams({
          trip: trip2,
          existing: [seat({ status: AssignmentStatus.Live })],
          tripsById: { "trip-1": twoCarTrip, "trip-2": trip2 },
        }),
      ).ok,
    ).toBe(true);
  });

  it("only the assigned field user can accept", () => {
    const pending = seat({ tripRole: TripRole.Passenger });
    expect(canAcceptAssignment(field, pending).ok).toBe(true);
    expect(canAcceptAssignment(admin, pending).ok).toBe(false);
    expect(canAcceptAssignment({ id: "user-2", accountRole: AccountRole.Field }, pending).ok).toBe(false);
  });

  it("starts an accepted trip only when nothing else is live", () => {
    const pendingStart = seat({ status: AssignmentStatus.Accepted });
    const tripsById = { "trip-1": twoCarTrip };
    expect(canStartAssignment(field, pendingStart, [pendingStart], tripsById).ok).toBe(true);
    expect(canStartAssignment(field, seat(), [seat()], tripsById).ok).toBe(false);
    const live = seat({ id: "live", tripId: "trip-1", status: AssignmentStatus.Live });
    const other = seat({ id: "next", tripId: "trip-2", status: AssignmentStatus.Accepted });
    expect(
      canStartAssignment(field, other, [live, other], { "trip-1": twoCarTrip, "trip-2": { ...twoCarTrip, id: "trip-2" } }).ok,
    ).toBe(false);
    expect(hasLiveAssignment("user-1", [live], tripsById)).toBe(true);
  });

  it("lets the field user forfeit a live trip and lets admin retract anything except live", () => {
    const live = seat({ status: AssignmentStatus.Live });
    const queued = seat({ status: AssignmentStatus.Accepted });
    expect(canForfeitAssignment(field, live).ok).toBe(true);
    expect(canForfeitAssignment(field, queued).ok).toBe(false);
    expect(canRetractAssignment(admin, queued).ok).toBe(true);
    expect(canRetractAssignment(admin, live).ok).toBe(false);
    expect(canRetractAssignment(admin, seat({ status: AssignmentStatus.Completed })).ok).toBe(false);
    expect(canRetractAssignment(field, queued).ok).toBe(false);
  });

  it("completes a live job only after the report has been sent", () => {
    const live = seat({ status: AssignmentStatus.Live });
    expect(canCompleteAssignment(field, live, "in_review").ok).toBe(true);
    expect(canCompleteAssignment(field, live, "draft").ok).toBe(false);
    expect(canCompleteAssignment(field, seat({ status: AssignmentStatus.Accepted }), "in_review").ok).toBe(false);
  });

  it("only allows filing a report on a live assignment", () => {
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Live }))).toBe(true);
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Accepted }))).toBe(false);
    expect(canFileInvoiceOnTrip(field, seat())).toBe(false);
  });
});

describe("closed history", () => {
  it("counts accepted and live seats, and refuses discard once someone is live", () => {
    const pending = { status: AssignmentStatus.PendingAccept };
    const accepted = { status: AssignmentStatus.Accepted };
    const live = { status: AssignmentStatus.Live };
    expect(crewFullyAccepted([])).toBe(false);
    expect(crewFullyAccepted([accepted, pending])).toBe(false);
    expect(crewFullyAccepted([accepted, accepted])).toBe(true);
    expect(crewFullyAccepted([accepted, live])).toBe(true);
    expect(canCloseTripAsHistory([accepted, pending]).ok).toBe(false);
    expect(canCloseTripAsHistory([accepted, live]).ok).toBe(true);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, [accepted, live])).toBe(true);
    expect(canDiscardIncompleteTrip([accepted, pending]).ok).toBe(true);
    expect(canDiscardIncompleteTrip([live]).ok).toBe(false);
    expect(canDiscardIncompleteTrip([accepted, accepted]).ok).toBe(false);
  });
});

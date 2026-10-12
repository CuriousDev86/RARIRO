import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  TripRole,
  TripStatus,
  canPullCounterpartEnd,
  compareHistoryNewestFirst,
  compareJobDate,
  compareJobThenLeg,
  compareShiftLegOrder,
  formatJobDate,
  canAcceptAssignment,
  canAssignUserToTrip,
  assignmentStatusAfterCloseAsHistory,
  canCloseTripAsHistory,
  canDiscardIncompleteTrip,
  canFileInvoiceOnTrip,
  canCompleteAssignment,
  canForfeitAssignment,
  canRetractAssignment,
  canPullCounterpartLive,
  canAdminDeleteTrip,
  canStartAssignment,
  tripCrewReadyToStart,
  shouldGoLiveOnAccept,
  carJobStatus,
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
    expect(compareJobThenLeg({ jobDate: "2026-10-09", leg: 2 }, { jobDate: "2026-10-09", leg: 1 })).toBeGreaterThan(0);
    expect(compareJobThenLeg({ jobDate: "2026-10-01", leg: 2 }, { jobDate: "2026-10-09", leg: 1 })).toBeLessThan(0);
    expect(compareShiftLegOrder({ jobDate: "2026-10-11", leg: 1 }, { jobDate: "2026-10-09", leg: 2 })).toBeLessThan(0);
    expect(compareHistoryNewestFirst({ jobDate: "2026-10-09", leg: 1 }, { jobDate: "2026-10-01", leg: 2 })).toBeLessThan(0);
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

  it("pulls the accepted same-car crewmate live, and on accept if they are already live", () => {
    const starter = seat({ id: "drv", status: AssignmentStatus.Live, tripRole: TripRole.Driver });
    const crew = seat({
      id: "psg",
      userId: "user-2",
      tripRole: TripRole.Passenger,
      status: AssignmentStatus.Accepted,
    });
    expect(canPullCounterpartLive(starter, crew, false)).toBe(true);
    expect(canPullCounterpartLive(starter, crew, true)).toBe(false);
    expect(canPullCounterpartLive(starter, { ...crew, carId: "lead" }, false)).toBe(true);
    expect(canPullCounterpartLive({ ...starter, status: AssignmentStatus.Accepted }, crew, false)).toBe(false);
    expect(shouldGoLiveOnAccept(crew, starter, false)).toBe(true);
    expect(shouldGoLiveOnAccept(crew, starter, true)).toBe(false);
    expect(shouldGoLiveOnAccept(crew, { ...starter, status: AssignmentStatus.Accepted }, false)).toBe(false);
    const ended = { ...starter, status: AssignmentStatus.Completed };
    const liveCrew = { ...crew, status: AssignmentStatus.Live };
    const otherCarLive = { ...liveCrew, id: "lead-psg", carId: "lead" };
    expect(canPullCounterpartEnd(ended, liveCrew, AssignmentStatus.Completed)).toBe(true);
    expect(canPullCounterpartEnd(ended, otherCarLive, AssignmentStatus.Completed)).toBe(true);
    expect(canPullCounterpartEnd({ ...starter, status: AssignmentStatus.Forfeited }, liveCrew, AssignmentStatus.Forfeited)).toBe(
      false,
    );
    expect(canPullCounterpartEnd(ended, { ...liveCrew, status: AssignmentStatus.Accepted }, AssignmentStatus.Completed)).toBe(
      false,
    );
  });

  it("starts an accepted trip only when nothing else is live", () => {
    const pendingStart = seat({ status: AssignmentStatus.Accepted });
    const tripsById = { "trip-1": twoCarTrip };
    expect(canStartAssignment(field, pendingStart, [pendingStart], tripsById).ok).toBe(true);
    const waitingCrew = seat({
      id: "psg",
      userId: "user-2",
      tripRole: TripRole.Passenger,
      status: AssignmentStatus.PendingAccept,
    });
    expect(canStartAssignment(field, pendingStart, [pendingStart, waitingCrew], tripsById).ok).toBe(false);
    expect(canStartAssignment(field, seat(), [seat()], tripsById).ok).toBe(false);
    const live = seat({ id: "live", tripId: "trip-1", status: AssignmentStatus.Live });
    const other = seat({ id: "next", tripId: "trip-2", status: AssignmentStatus.Accepted });
    expect(
      canStartAssignment(field, other, [live, other], { "trip-1": twoCarTrip, "trip-2": { ...twoCarTrip, id: "trip-2" } }).ok,
    ).toBe(false);
    expect(hasLiveAssignment("user-1", [live], tripsById)).toBe(true);
    const rearReady = seat({ status: AssignmentStatus.Accepted });
    const rearPsg = seat({
      id: "rear-psg",
      userId: "user-2",
      tripRole: TripRole.Passenger,
      status: AssignmentStatus.Accepted,
    });
    const leadWaiting = seat({
      id: "lead-drv",
      carId: "lead",
      userId: "user-3",
      tripRole: TripRole.Driver,
      status: AssignmentStatus.PendingAccept,
    });
    expect(tripCrewReadyToStart("trip-1", [rearReady, rearPsg, leadWaiting])).toBe(false);
    expect(canStartAssignment(field, rearReady, [rearReady, rearPsg, leadWaiting], tripsById).ok).toBe(false);
    const leadOk = { ...leadWaiting, status: AssignmentStatus.Accepted };
    expect(tripCrewReadyToStart("trip-1", [rearReady, rearPsg, leadOk])).toBe(true);
    expect(canStartAssignment(field, rearReady, [rearReady, rearPsg, leadOk], tripsById).ok).toBe(true);
    const leg1 = { ...twoCarTrip, id: "trip-1", shiftId: "shift-1", leg: 1 };
    const leg2 = { ...twoCarTrip, id: "trip-2", shiftId: "shift-1", leg: 2 };
    const nextLeg = seat({ id: "next", tripId: "trip-2", status: AssignmentStatus.Accepted });
    expect(
      canStartAssignment(field, nextLeg, [pendingStart, nextLeg], { "trip-1": leg1, "trip-2": leg2 }).ok,
    ).toBe(false);
    expect(
      canStartAssignment(
        field,
        nextLeg,
        [{ ...pendingStart, status: AssignmentStatus.Completed }, nextLeg],
        { "trip-1": leg1, "trip-2": leg2 },
      ).ok,
    ).toBe(true);
  });

  it("lets admin delete a trip even if someone is still live", () => {
    expect(canAdminDeleteTrip([{ status: AssignmentStatus.Completed }, { status: AssignmentStatus.Forfeited }]).ok).toBe(
      true,
    );
    expect(canAdminDeleteTrip([{ status: AssignmentStatus.Live }]).ok).toBe(true);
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

  it("completes a live job without waiting for the report", () => {
    const live = seat({ status: AssignmentStatus.Live });
    expect(canCompleteAssignment(field, live, "in_review").ok).toBe(true);
    expect(canCompleteAssignment(field, live, "draft").ok).toBe(true);
    expect(canCompleteAssignment(field, seat({ status: AssignmentStatus.Accepted }), "in_review").ok).toBe(false);
  });

  it("allows filing a report on live, completed, or forfeited assignments", () => {
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Live }))).toBe(true);
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Completed }))).toBe(true);
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Accepted }))).toBe(false);
    expect(canFileInvoiceOnTrip(field, seat())).toBe(false);
    expect(canFileInvoiceOnTrip(field, seat({ status: AssignmentStatus.Forfeited }))).toBe(true);
  });
});

describe("car job status", () => {
  it("treats the car as one job", () => {
    expect(carJobStatus([seat({ status: AssignmentStatus.PendingAccept })])).toBe(AssignmentStatus.PendingAccept);
    expect(
      carJobStatus([
        seat({ status: AssignmentStatus.Accepted }),
        seat({ id: "b", userId: "user-2", tripRole: TripRole.Passenger, status: AssignmentStatus.Accepted }),
      ]),
    ).toBe(AssignmentStatus.Accepted);
    expect(
      carJobStatus([
        seat({ status: AssignmentStatus.Live }),
        seat({ id: "b", userId: "user-2", tripRole: TripRole.Passenger, status: AssignmentStatus.Live }),
      ]),
    ).toBe(AssignmentStatus.Live);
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
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, [accepted, live])).toBe(false);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, [{ status: AssignmentStatus.Completed }])).toBe(true);
    expect(canDiscardIncompleteTrip([accepted, pending]).ok).toBe(true);
    expect(canDiscardIncompleteTrip([live]).ok).toBe(false);
    expect(canDiscardIncompleteTrip([accepted, accepted]).ok).toBe(false);
    expect(assignmentStatusAfterCloseAsHistory(AssignmentStatus.Live)).toBe(AssignmentStatus.Completed);
    expect(assignmentStatusAfterCloseAsHistory(AssignmentStatus.Accepted)).toBe(AssignmentStatus.Completed);
    expect(assignmentStatusAfterCloseAsHistory(AssignmentStatus.Forfeited)).toBe(AssignmentStatus.Forfeited);
  });
});

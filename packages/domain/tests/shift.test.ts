import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  TripRole,
  TripStatus,
  canAddShiftLeg,
  continuingUserIds,
  groupByShiftId,
  nextShiftLeg,
  shiftIsClosed,
  shiftLabel,
  shiftLegReadyToStart,
  occupyingSeatsCompleted,
  tripIsLastShiftLeg,
} from "../src";

const admin = { id: "admin-1", accountRole: AccountRole.Admin };
const field = { id: "user-1", accountRole: AccountRole.Field };

describe("shift legs", () => {
  it("starts a new shift at leg 1 and numbers the next leg from the highest", () => {
    expect(nextShiftLeg([])).toBe(1);
    expect(nextShiftLeg([{ leg: 1 }])).toBe(2);
    expect(nextShiftLeg([{ leg: 1 }, { leg: 2 }])).toBe(3);
  });

  it("only lets an admin add the next leg", () => {
    expect(canAddShiftLeg(admin)).toBe(true);
    expect(canAddShiftLeg(field)).toBe(false);
  });

  it("treats a shift as closed only when every leg is closed", () => {
    expect(shiftIsClosed([{ status: TripStatus.Open }, { status: TripStatus.Closed }])).toBe(false);
    expect(shiftIsClosed([{ status: TripStatus.Closed }, { status: TripStatus.Closed }])).toBe(true);
  });

  it("marks who continues from the previous leg when the passenger or car pair changes", () => {
    const leg1 = [
      { userId: "dana", status: AssignmentStatus.Completed, tripRole: TripRole.Driver },
      { userId: "alex", status: AssignmentStatus.Completed, tripRole: TripRole.Passenger },
    ];
    const leg2 = [
      { userId: "dana", status: AssignmentStatus.PendingAccept, tripRole: TripRole.Driver },
      { userId: "pat", status: AssignmentStatus.PendingAccept, tripRole: TripRole.Passenger },
    ];
    expect(continuingUserIds(leg1, leg2)).toEqual(["dana"]);
  });

  it("groups trips by shift and labels date plus leg range", () => {
    const grouped = groupByShiftId([
      { id: "t2", shiftId: "s1", leg: 2, jobDate: "2026-10-11", reference: "B" },
      { id: "t1", shiftId: "s1", leg: 1, jobDate: "2026-10-10", reference: "A" },
      { id: "t3", shiftId: "s2", leg: 1, jobDate: "2026-10-12", reference: "C" },
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].trips.map((t) => t.leg)).toEqual([1, 2]);
    expect(
      shiftLabel([
        { jobDate: "2026-10-10", leg: 1, reference: "A" },
        { jobDate: "2026-10-11", leg: 2, reference: "B" },
      ]),
    ).toBe("10/10/2026 – 11/10/2026 · Legs 1–2 · A");
  });

  it("lets the crew accept the next leg early, but not start it until the previous leg is completed", () => {
    const leg1 = { id: "t1", shiftId: "s1", leg: 1 };
    const leg2 = { id: "t2", shiftId: "s1", leg: 2 };
    const legs = [leg1, leg2];
    const acceptedBoth = [
      { tripId: "t1", status: AssignmentStatus.Accepted },
      { tripId: "t1", status: AssignmentStatus.Accepted },
      { tripId: "t2", status: AssignmentStatus.Accepted },
      { tripId: "t2", status: AssignmentStatus.Accepted },
    ];
    expect(shiftLegReadyToStart(leg1, legs, acceptedBoth)).toBe(true);
    expect(shiftLegReadyToStart(leg2, legs, acceptedBoth)).toBe(false);
    const liveFirst = acceptedBoth.map((a) =>
      a.tripId === "t1" ? { ...a, status: AssignmentStatus.Live } : a,
    );
    expect(shiftLegReadyToStart(leg2, legs, liveFirst)).toBe(false);
    const doneFirst = acceptedBoth.map((a) =>
      a.tripId === "t1" ? { ...a, status: AssignmentStatus.Completed } : a,
    );
    expect(occupyingSeatsCompleted("t1", doneFirst)).toBe(true);
    expect(shiftLegReadyToStart(leg2, legs, doneFirst)).toBe(true);
    expect(shiftLegReadyToStart(leg2, [leg2], acceptedBoth)).toBe(false);
    const allDroppedFirst = acceptedBoth.map((a) =>
      a.tripId === "t1" ? { ...a, status: AssignmentStatus.Forfeited } : a,
    );
    expect(occupyingSeatsCompleted("t1", allDroppedFirst)).toBe(true);
    expect(shiftLegReadyToStart(leg2, legs, allDroppedFirst)).toBe(true);
  });

  it("treats home base as last-leg only", () => {
    const leg1 = { id: "t1", shiftId: "s1", leg: 1 };
    const leg2 = { id: "t2", shiftId: "s1", leg: 2 };
    expect(tripIsLastShiftLeg(leg1, [leg1, leg2])).toBe(false);
    expect(tripIsLastShiftLeg(leg2, [leg1, leg2])).toBe(true);
    expect(tripIsLastShiftLeg(leg1, [leg1])).toBe(true);
    expect(tripIsLastShiftLeg({ id: "solo", shiftId: "", leg: 1 }, [])).toBe(true);
  });
});

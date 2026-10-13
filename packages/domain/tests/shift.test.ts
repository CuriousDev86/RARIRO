import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  TripRole,
  TripStatus,
  canAddShiftLeg,
  canCloseShiftAsHistory,
  carTransitLayout,
  continuingUserIds,
  groupByShiftId,
  groupFieldPastJobs,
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

  it("lets admin close a shift only when every open leg’s occupying crew has completed", () => {
    const done = { status: AssignmentStatus.Completed };
    const live = { status: AssignmentStatus.Live };
    expect(
      canCloseShiftAsHistory([
        { status: TripStatus.Open, assignments: [done, done] },
        { status: TripStatus.Open, assignments: [done, done] },
      ]).ok,
    ).toBe(true);
    expect(
      canCloseShiftAsHistory([
        { status: TripStatus.Closed, assignments: [done, done] },
        { status: TripStatus.Open, assignments: [done, done] },
      ]).ok,
    ).toBe(true);
    expect(
      canCloseShiftAsHistory([
        { status: TripStatus.Open, assignments: [done, done] },
        { status: TripStatus.Open, assignments: [done, live] },
      ]).ok,
    ).toBe(false);
    expect(canCloseShiftAsHistory([{ status: TripStatus.Closed, assignments: [done, done] }]).ok).toBe(false);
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

  it("groups a field user’s past jobs by shift using the first-leg reference", () => {
    const groups = groupFieldPastJobs(
      [
        { id: "j2", shiftId: "s1", jobDate: "2026-10-11", leg: 2, reference: "B" },
        { id: "j1", shiftId: "s1", jobDate: "2026-10-10", leg: 1, reference: "A" },
        { id: "j3", shiftId: "s2", jobDate: "2026-10-12", leg: 1, reference: "C" },
        { id: "custom", shiftId: null, jobDate: "2026-10-09", leg: 0, reference: "Custom" },
      ],
      [
        { shiftId: "s1", jobDate: "2026-10-10", leg: 1, reference: "A" },
        { shiftId: "s1", jobDate: "2026-10-11", leg: 2, reference: "B" },
        { shiftId: "s2", jobDate: "2026-10-12", leg: 1, reference: "C" },
      ],
    );
    expect(groups.map((g) => g.key)).toEqual(["s2", "s1", "solo:custom"]);
    expect(groups[0]).toMatchObject({ multiLeg: false, label: "12/10/2026 · Leg 1 · C" });
    expect(groups[1].label).toBe("10/10/2026 – 11/10/2026 · Legs 1–2 · A");
    expect(groups[1].multiLeg).toBe(true);
    expect(groups[1].jobs.map((j) => j.leg)).toEqual([1, 2]);
  });

  it("keeps the shift’s first-leg reference when the user only finished a later leg", () => {
    const groups = groupFieldPastJobs(
      [{ id: "j2", shiftId: "s1", jobDate: "2026-10-11", leg: 2, reference: "B" }],
      [
        { shiftId: "s1", jobDate: "2026-10-10", leg: 1, reference: "A" },
        { shiftId: "s1", jobDate: "2026-10-11", leg: 2, reference: "B" },
      ],
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("10/10/2026 – 11/10/2026 · Legs 1–2 · A");
    expect(groups[0].jobs.map((j) => j.id)).toEqual(["j2"]);
    expect(groups[0].shiftLegCount).toBe(2);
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

describe("car transit layout", () => {
  const trips = [
    { id: "t1", shiftId: "s1", leg: 1 },
    { id: "t2", shiftId: "s1", leg: 2 },
    { id: "t3", shiftId: "s1", leg: 3 },
  ];
  const cars = [
    { tripId: "t1", carId: "lead1", position: CarPosition.Lead },
    { tripId: "t1", carId: "rear1", position: CarPosition.Rear },
    { tripId: "t2", carId: "lead2", position: CarPosition.Lead },
    { tripId: "t2", carId: "rear2", position: CarPosition.Rear },
    { tripId: "t3", carId: "lead3", position: CarPosition.Lead },
    { tripId: "t3", carId: "rear3", position: CarPosition.Rear },
  ];
  const seat = (
    tripId: string,
    carId: string,
    userId: string,
    status: (typeof AssignmentStatus)[keyof typeof AssignmentStatus] = AssignmentStatus.Accepted,
  ) => ({ tripId, carId, userId, status });

  it("uses the standard home-base invoice when the car is only on one leg", () => {
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: [{ id: "t1", shiftId: "s1", leg: 1 }],
        tripCars: [cars[1]],
        assignments: [seat("t1", "rear1", "dana"), seat("t1", "rear1", "alex")],
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("keeps stay-out layout when the same pair continues, then starts the next leg at PUP", () => {
    const assignments = [
      seat("t1", "lead1", "dana"),
      seat("t1", "lead1", "alex"),
      seat("t2", "lead2", "dana"),
      seat("t2", "lead2", "alex"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Lead,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: false });
    expect(
      carTransitLayout({
        tripId: "t2",
        userId: "alex",
        carPosition: CarPosition.Lead,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: false, includeHomeBase: true });
  });

  it("sends both reports home when either partner is not on the next leg", () => {
    const assignments = [
      seat("t1", "rear1", "dana"),
      seat("t1", "rear1", "alex"),
      seat("t2", "rear2", "dana"),
      seat("t2", "rear2", "pat"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "alex",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
    expect(
      carTransitLayout({
        tripId: "t2",
        userId: "pat",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("sends both Leg 1 reports home when the pair is not together on Leg 2", () => {
    const assignments = [
      seat("t1", "rear1", "moby"),
      seat("t1", "rear1", "ricky"),
      seat("t2", "rear2", "ricky"),
      seat("t2", "rear2", "pat"),
      seat("t3", "rear3", "moby"),
      seat("t3", "rear3", "ricky"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "moby",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "ricky",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
    expect(
      carTransitLayout({
        tripId: "t3",
        userId: "moby",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("returns both to base when a middle leg is missing from the shift list (unsent cannot see a skipped leg)", () => {
    const assignments = [
      seat("t1", "rear1", "moby"),
      seat("t1", "rear1", "ricky"),
      seat("t3", "rear3", "moby"),
      seat("t3", "rear3", "ricky"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "moby",
        carPosition: CarPosition.Rear,
        shiftTrips: [trips[0], trips[2]],
        tripCars: [cars[1], cars[5]],
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("treats a pending middle-leg seat as not continuing, so the report goes home", () => {
    const assignments = [
      seat("t1", "rear1", "moby", AssignmentStatus.Completed),
      seat("t1", "rear1", "ricky", AssignmentStatus.Completed),
      seat("t2", "rear2", "moby", AssignmentStatus.PendingAccept),
      seat("t2", "rear2", "ricky", AssignmentStatus.Accepted),
      seat("t3", "rear3", "moby", AssignmentStatus.Accepted),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "moby",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("starts a joiner on the way, even on Leg 2 or 3", () => {
    const assignments = [
      seat("t1", "rear1", "dana"),
      seat("t1", "rear1", "alex"),
      seat("t2", "rear2", "dana"),
      seat("t2", "rear2", "alex"),
      seat("t3", "rear3", "dana"),
      seat("t3", "rear3", "blake"),
    ];
    expect(
      carTransitLayout({
        tripId: "t2",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: false, includeHomeBase: true });
    expect(
      carTransitLayout({
        tripId: "t3",
        userId: "blake",
        carPosition: CarPosition.Rear,
        shiftTrips: trips,
        tripCars: cars,
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("keeps stay-out when the same pair swaps rear for lead on the next leg", () => {
    const assignments = [
      seat("t1", "rear1", "dana"),
      seat("t1", "rear1", "alex"),
      seat("t2", "lead2", "dana"),
      seat("t2", "lead2", "alex"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: false });
    expect(
      carTransitLayout({
        tripId: "t2",
        userId: "alex",
        carPosition: CarPosition.Lead,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: false, includeHomeBase: true });
  });

  it("keeps stay-out when the same pair swaps lead for rear on the next leg", () => {
    const assignments = [
      seat("t1", "lead1", "lee"),
      seat("t1", "lead1", "sam"),
      seat("t2", "rear2", "lee"),
      seat("t2", "rear2", "sam"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "lee",
        carPosition: CarPosition.Lead,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: false });
    expect(
      carTransitLayout({
        tripId: "t2",
        userId: "sam",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: false, includeHomeBase: true });
  });

  it("lets lead stay out while rear returns to base on the same shift", () => {
    const assignments = [
      seat("t1", "lead1", "lee"),
      seat("t1", "lead1", "sam"),
      seat("t1", "rear1", "dana"),
      seat("t1", "rear1", "alex"),
      seat("t2", "lead2", "lee"),
      seat("t2", "lead2", "sam"),
      seat("t2", "rear2", "pat"),
      seat("t2", "rear2", "blake"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "lee",
        carPosition: CarPosition.Lead,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: false });
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: true });
  });

  it("ignores forfeited seats when deciding whether the pair continues", () => {
    const assignments = [
      seat("t1", "rear1", "dana"),
      seat("t1", "rear1", "alex", AssignmentStatus.Forfeited),
      seat("t2", "rear2", "dana"),
    ];
    expect(
      carTransitLayout({
        tripId: "t1",
        userId: "dana",
        carPosition: CarPosition.Rear,
        shiftTrips: trips.slice(0, 2),
        tripCars: cars.slice(0, 4),
        assignments,
      }),
    ).toEqual({ firstMovement: true, includeHomeBase: false });
  });
});

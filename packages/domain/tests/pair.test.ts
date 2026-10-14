import { describe, expect, it } from "vitest";
import {
  InvoiceStatus,
  TripRole,
  canMarkReady,
  canRetractReady,
  groupCarLegs,
  hoursMatch,
  shiftCarBlockNeedsAdmin,
  pairSeatState,
  reportHours,
  reportMiles,
  shiftCarInvoiceBlocks,
  type PairSeat,
} from "../src";

function seat(overrides: Partial<PairSeat> = {}): PairSeat {
  return {
    role: TripRole.Driver,
    status: InvoiceStatus.Draft,
    readyAt: null,
    filesSeparately: false,
    hours: 6,
    ...overrides,
  };
}

const passenger = (overrides: Partial<PairSeat> = {}) => seat({ role: TripRole.Passenger, ...overrides });

describe("report hours match what the invoice prints", () => {
  const returnToBase = [
    { label: "UK team on way to location", occurredAt: "2026-10-13T15:39:00Z", odometer: 118608 },
    { label: "UK team arrived PUP", occurredAt: "2026-10-13T17:50:00Z", odometer: 118720 },
    { label: "UK team on route to DOP", occurredAt: "2026-10-13T17:56:00Z", odometer: 118720 },
    { label: "UK team arrived at DOP", occurredAt: "2026-10-13T20:03:00Z", odometer: 118810 },
    { label: "UK team heading back to base", occurredAt: "2026-10-13T20:10:00Z", odometer: 118810 },
    { label: "UK team back at base", occurredAt: "2026-10-13T21:22:00Z", odometer: 118900 },
  ];

  it("uses first to last stamp, and driver odometer for miles", () => {
    const report = { events: returnToBase, includeHomeBase: true, firstMovement: true };
    expect(reportHours(report)).toBe(5.72);
    expect(reportMiles(report)).toBe(292);
  });

  it("ignores hidden home-base stamps left over on a stay-out report", () => {
    const stayOut = [
      ...returnToBase.slice(0, 4),
      { label: "UK team finish task", occurredAt: "2026-10-13T21:00:00Z", odometer: 118810 },
      { label: "UK team back at base", occurredAt: "2026-10-14T02:00:00Z", odometer: 118999 },
    ];
    const report = { events: stayOut, includeHomeBase: false, firstMovement: true };
    expect(reportHours(report)).toBe(5.35);
  });

  it("picks the stamped row over an empty duplicate", () => {
    const withDuplicate = [
      ...returnToBase.slice(0, 5),
      { label: "UK team back at base", occurredAt: null, odometer: null },
      returnToBase[5],
    ];
    const report = { events: withDuplicate, includeHomeBase: true, firstMovement: true };
    expect(reportHours(report)).toBe(5.72);
  });

  it("keeps a stay-out report on the clock until the next start at PUP", () => {
    const report = {
      events: [
        ...returnToBase.slice(0, 4),
        { label: "UK team finish task", occurredAt: "2026-10-13T21:00:00Z", odometer: 118810 },
      ],
      includeHomeBase: false,
      firstMovement: true,
      paidUntilOccurredAt: "2026-10-14T07:39:00Z",
    };
    expect(reportHours(report)).toBe(16);
  });

  it("treats hours as matching only when both are known and equal to the minute", () => {
    expect(hoursMatch(5.72, 5.72)).toBe(true);
    expect(hoursMatch(5.72, 5.73)).toBe(false);
    expect(hoursMatch(null, 5.72)).toBe(false);
  });
});

describe("driver and passenger send together", () => {
  it("waits when the first seat is ready, then sends both on the second", () => {
    expect(canMarkReady(seat(), passenger())).toEqual({ ok: true, sendNow: false });
    expect(canMarkReady(passenger(), seat({ readyAt: "2026-10-13T22:00:00Z" }))).toEqual({ ok: true, sendNow: true });
  });

  it("blocks the second seat when hours don’t match, and points to filing separately", () => {
    const result = canMarkReady(passenger({ hours: 7 }), seat({ readyAt: "2026-10-13T22:00:00Z", hours: 6 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/don’t match the driver’s report.*file separately/);
  });

  it("does not block on hours while the partner is still filling", () => {
    expect(canMarkReady(passenger({ hours: 7 }), seat({ hours: 6 }))).toEqual({ ok: true, sendNow: false });
  });

  it("sends a seat that files separately on its own", () => {
    expect(canMarkReady(passenger({ filesSeparately: true, hours: 9 }), seat())).toEqual({ ok: true, sendNow: true });
    expect(canMarkReady(seat(), passenger({ filesSeparately: true }))).toEqual({ ok: true, sendNow: true });
    expect(canMarkReady(seat(), null)).toEqual({ ok: true, sendNow: true });
  });

  it("joins a partner who was already sent when the hours match", () => {
    expect(canMarkReady(passenger(), seat({ status: InvoiceStatus.InReview }))).toEqual({ ok: true, sendNow: true });
  });

  it("joins a partner sent before Ready existed, who has no stored hours", () => {
    expect(canMarkReady(passenger({ hours: 7 }), seat({ status: InvoiceStatus.InReview, hours: null }))).toEqual({
      ok: true,
      sendNow: true,
    });
  });

  it("will not mark ready twice or after sending", () => {
    expect(canMarkReady(seat({ readyAt: "2026-10-13T22:00:00Z" }), passenger()).ok).toBe(false);
    expect(canMarkReady(seat({ status: InvoiceStatus.InReview }), passenger()).ok).toBe(false);
  });

  it("lets a ready seat retract until the pair is sent", () => {
    expect(canRetractReady(seat({ readyAt: "2026-10-13T22:00:00Z" })).ok).toBe(true);
    expect(canRetractReady(seat()).ok).toBe(false);
    expect(canRetractReady(seat({ status: InvoiceStatus.InReview, readyAt: "2026-10-13T22:00:00Z" })).ok).toBe(false);
  });

  it("shows each seat where the pair is", () => {
    const ready = "2026-10-13T22:00:00Z";
    expect(pairSeatState(seat(), passenger())).toBe("draft");
    expect(pairSeatState(seat({ readyAt: ready }), passenger())).toBe("waiting_for_partner");
    expect(pairSeatState(passenger(), seat({ readyAt: ready }))).toBe("partner_ready");
    expect(pairSeatState(passenger({ filesSeparately: true }), seat({ readyAt: ready }))).toBe("draft");
    expect(pairSeatState(seat({ status: InvoiceStatus.Returned }), passenger())).toBe("returned");
    expect(pairSeatState(seat({ status: InvoiceStatus.Accepted }), passenger())).toBe("sent");
  });
});

describe("one car’s shift invoice", () => {
  const accepted = { status: InvoiceStatus.Accepted };

  it("prints when every leg is an accepted pair with matching hours", () => {
    expect(
      shiftCarInvoiceBlocks([
        { jobDate: "2026-10-13", leg: 2, driver: seat({ ...accepted, hours: 4 }), passenger: passenger({ ...accepted, hours: 4 }) },
        { jobDate: "2026-10-13", leg: 1, driver: seat(accepted), passenger: passenger({ status: InvoiceStatus.Exported }) },
      ]),
    ).toEqual([]);
  });

  it("explains each leg that blocks it, in leg order", () => {
    expect(
      shiftCarInvoiceBlocks([
        { jobDate: "2026-10-13", leg: 3, driver: seat(accepted), passenger: passenger({ ...accepted, hours: 5 }) },
        { jobDate: "2026-10-13", leg: 2, driver: seat(accepted), passenger: passenger({ status: InvoiceStatus.InReview }) },
        { jobDate: "2026-10-13", leg: 1, driver: seat(accepted), passenger: passenger({ ...accepted, filesSeparately: true }) },
        { jobDate: "2026-10-13", leg: 4, driver: null, passenger: passenger(accepted) },
      ]).map((b) => b.message),
    ).toEqual([
      "Leg 1: the passenger filed separately",
      "Leg 2: the passenger’s report is not accepted yet",
      "Leg 3: driver and passenger hours don’t match",
      "Leg 4: no driver report",
    ]);
  });

  it("allows a car with only a driver on a leg", () => {
    expect(shiftCarInvoiceBlocks([{ jobDate: "2026-10-13", leg: 1, driver: seat(accepted), passenger: null }])).toEqual([]);
  });

  it("does not call unknown hours a mismatch, and flags what needs the admin", () => {
    const blocks = shiftCarInvoiceBlocks([
      { jobDate: "2026-10-13", leg: 1, driver: seat({ ...accepted, hours: null }), passenger: passenger(accepted) },
      { jobDate: "2026-10-13", leg: 2, driver: seat(accepted), passenger: passenger({ ...accepted, hours: 7 }) },
      { jobDate: "2026-10-13", leg: 3, driver: seat(accepted), passenger: passenger({ status: InvoiceStatus.InReview }) },
    ]);
    expect(blocks.map((b) => b.kind)).toEqual(["hours", "pending"]);
    expect(blocks.map(shiftCarBlockNeedsAdmin)).toEqual([true, false]);
  });
});

describe("one card per car per leg", () => {
  const base = { origin: "staff", trip_id: "t1", car_position: "lead", files_separately: false };
  const d = { ...base, id: "d", owner_role: TripRole.Driver, assignment_id: "a1" };
  const p = { ...base, id: "p", owner_role: TripRole.Passenger, assignment_id: "a2" };

  it("pairs the driver and passenger of one car, driver first", () => {
    const [unit, ...rest] = groupCarLegs([p, d]);
    expect(rest).toEqual([]);
    expect(unit.joint).toBe(true);
    expect(unit.invoices.map((i) => i.id)).toEqual(["d", "p"]);
  });

  it("keeps the other car, a separate filer and custom reports apart", () => {
    const rear = { ...d, id: "r", car_position: "rear" };
    const separate = { ...p, files_separately: true };
    const custom = { ...d, id: "c", assignment_id: null };
    const admin = { ...p, id: "x", origin: "admin" };
    const units = groupCarLegs([d, rear, separate, custom, admin]);
    expect(units.map((u) => u.invoices.map((i) => i.id))).toEqual([["d"], ["r"], ["p"], ["c"], ["x"]]);
    expect(units.every((u) => !u.joint)).toBe(true);
  });

  it("never puts two drivers in one unit", () => {
    const units = groupCarLegs([d, { ...d, id: "d2" }]);
    expect(units.map((u) => u.invoices.map((i) => i.id))).toEqual([["d"], ["d2"]]);
  });
});

/**
 * One real job, end to end, as domain rules. If this file fails, the product is wrong —
 * not the screens. Run: npm test
 */
import { describe, expect, it } from "vitest";
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  InvoiceOrigin,
  InvoiceStatus,
  TripRole,
  TripStatus,
  canAcceptInvoice,
  canAdminDeleteTrip,
  canCopyJourneyToPartnerDraft,
  canEditInvoice,
  canExport,
  canForceExport,
  canReturnInvoice,
  canStartAssignment,
  canSubmitForReview,
  canViewSensitiveProfile,
  combineEventDateTime,
  displayInvoiceTitle,
  hoursFromEvents,
  staffInvoiceComplete,
  timePay,
  tripCrewReadyToStart,
  type Assignment,
  type Invoice,
  type Trip,
} from "../src";

const admin = { id: "admin-1", accountRole: AccountRole.Admin };
const leadDrv = { id: "lead-drv", accountRole: AccountRole.Field };
const leadPsg = { id: "lead-psg", accountRole: AccountRole.Field };
const rearDrv = { id: "rear-drv", accountRole: AccountRole.Field };
const rearPsg = { id: "rear-psg", accountRole: AccountRole.Field };

const trip: Trip = {
  id: "trip-1",
  reference: "A447509 // INTL-495",
  leg: 1,
  jobDate: "2026-10-09",
  route: "Dover to Hounslow",
  status: TripStatus.Open,
  cars: [
    { id: "lead", position: CarPosition.Lead, vehicleLabel: "Lead" },
    { id: "rear", position: CarPosition.Rear, vehicleLabel: "Rear" },
  ],
};

function asg(overrides: Partial<Assignment>): Assignment {
  return {
    id: "a",
    tripId: trip.id,
    carId: "rear",
    userId: rearDrv.id,
    tripRole: TripRole.Driver,
    status: AssignmentStatus.PendingAccept,
    ...overrides,
  };
}

function report(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: "inv-1",
    origin: InvoiceOrigin.Staff,
    status: InvoiceStatus.Draft,
    tripId: trip.id,
    assignmentId: "a-rear-psg",
    ownerId: rearPsg.id,
    ownerRole: TripRole.Passenger,
    carPosition: CarPosition.Rear,
    tripLeg: 1,
    counterpartId: rearDrv.id,
    counterpartName: "Rear Driver",
    ownerName: "Rear Passenger",
    tripReference: trip.reference,
    route: trip.route,
    jobDate: trip.jobDate,
    title: "09/10/2026 · Leg 1 · A447509 // INTL-495",
    noExpenses: true,
    expenses: [],
    events: [
      { id: "e1", label: "On way", location: "Dover", occurredAt: "2026-10-09T04:09:00", odometer: 100 },
      { id: "e2", label: "Home", location: "Hounslow", occurredAt: "2026-10-09T13:09:00", odometer: 250 },
    ],
    lastSubmittedSnapshot: null,
    returnReason: null,
    exportKind: null,
    exportedAt: null,
    hourlyRate: 18,
    ...overrides,
  };
}

describe("two-car live lock", () => {
  const crew = [
    asg({ id: "1", carId: "lead", userId: leadDrv.id, tripRole: TripRole.Driver, status: AssignmentStatus.Accepted }),
    asg({ id: "2", carId: "lead", userId: leadPsg.id, tripRole: TripRole.Passenger, status: AssignmentStatus.Accepted }),
    asg({ id: "3", carId: "rear", userId: rearDrv.id, tripRole: TripRole.Driver, status: AssignmentStatus.Accepted }),
    asg({ id: "4", carId: "rear", userId: rearPsg.id, tripRole: TripRole.Passenger, status: AssignmentStatus.PendingAccept }),
  ];

  it("keeps Start locked on both cars until every seat has accepted", () => {
    expect(tripCrewReadyToStart(trip.id, crew)).toBe(false);
    expect(canStartAssignment(rearDrv, crew[2], crew, { "trip-1": trip }).ok).toBe(false);
    expect(canStartAssignment(leadDrv, crew[0], crew, { "trip-1": trip }).ok).toBe(false);
  });

  it("allows Start once the last person accepts — anyone starting takes the whole trip live", () => {
    const ready = crew.map((a) => (a.id === "4" ? { ...a, status: AssignmentStatus.Accepted } : a));
    expect(tripCrewReadyToStart(trip.id, ready)).toBe(true);
    expect(canStartAssignment(rearDrv, ready[2], ready, { "trip-1": trip }).ok).toBe(true);
    expect(canStartAssignment(leadDrv, ready[0], ready, { "trip-1": trip }).ok).toBe(true);
  });

  it("lets admin delete a trip even while someone is live", () => {
    expect(canAdminDeleteTrip(crew).ok).toBe(true);
    expect(canAdminDeleteTrip([...crew, asg({ id: "live", status: AssignmentStatus.Live })]).ok).toBe(true);
  });
});

describe("transit report", () => {
  it("lets a passenger copy an incomplete draft onto the driver, but not submit it", () => {
    const incomplete = report({
      events: [{ id: "e1", label: "On way", location: null, occurredAt: null, odometer: null }],
    });
    const driverDraft = report({
      id: "inv-drv",
      ownerId: rearDrv.id,
      ownerRole: TripRole.Driver,
      assignmentId: "a-rear-drv",
      counterpartId: rearPsg.id,
    });
    expect(staffInvoiceComplete(incomplete)).toBe(false);
    expect(canSubmitForReview(rearPsg, incomplete).ok).toBe(false);
    expect(
      canCopyJourneyToPartnerDraft({ actor: rearPsg, from: incomplete, partner: driverDraft }),
    ).toBe(true);
    expect(
      canCopyJourneyToPartnerDraft({ actor: rearDrv, from: driverDraft, partner: incomplete }),
    ).toBe(false);
  });

  it("requires a complete report to submit, then only admin can accept, return, or export", () => {
    const draft = report();
    expect(canSubmitForReview(rearPsg, draft)).toEqual({ ok: true });
    expect(canSubmitForReview(rearDrv, draft).ok).toBe(false);
    expect(canSubmitForReview(admin, draft).ok).toBe(false);
    expect(canEditInvoice(rearPsg, { ...draft, status: InvoiceStatus.InReview })).toBe(false);

    const inReview = report({ status: InvoiceStatus.InReview });
    expect(canSubmitForReview(rearPsg, inReview).ok).toBe(false);
    expect(canAcceptInvoice(admin, inReview)).toBe(true);
    expect(canReturnInvoice(admin, inReview)).toBe(true);
    expect(canAcceptInvoice(rearPsg, inReview)).toBe(false);
    expect(canExport(admin, inReview)).toBe(false);

    const accepted = report({ status: InvoiceStatus.Accepted });
    expect(canExport(admin, accepted)).toBe(true);
    expect(canForceExport(admin, accepted)).toBe(false);
    expect(canExport(rearPsg, accepted)).toBe(false);
  });

  it("pays hours × the profile rate and keeps the route off the title", () => {
    const hours = hoursFromEvents(report().events);
    expect(hours).toBe(9);
    expect(timePay(hours, 18)).toBe(162);
    expect(timePay(hours, null)).toBeNull();
    expect(
      displayInvoiceTitle("09/10/2026 · Leg 1 · A447509 // INTL-495 · Dover to Hounslow", {
        jobDate: trip.jobDate,
        leg: 1,
        reference: trip.reference,
        route: trip.route,
      }),
    ).toBe("09/10/2026 · Leg 1 · A447509 // INTL-495");
  });

  it("stores event clocks as separate date and time, using the job date when the date is left as-is", () => {
    expect(combineEventDateTime("09:10:26", "04:09", trip.jobDate)).toEqual({
      ok: true,
      iso: "2026-10-09T04:09:00",
    });
    expect(combineEventDateTime("10:10:26", "01:00", trip.jobDate)).toEqual({
      ok: true,
      iso: "2026-10-10T01:00:00",
    });
    expect(combineEventDateTime("09:10:26", "", trip.jobDate)).toEqual({ ok: true, iso: null });
    expect(combineEventDateTime("09:10:26", "25:00", trip.jobDate).ok).toBe(false);
  });
});

describe("who can see what", () => {
  it("keeps another field user off this person's profile and invoices", () => {
    expect(canViewSensitiveProfile(rearPsg, rearPsg.id)).toBe(true);
    expect(canViewSensitiveProfile(rearDrv, rearPsg.id)).toBe(false);
    expect(canViewSensitiveProfile(admin, rearPsg.id)).toBe(true);
    expect(canEditInvoice(rearDrv, report())).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  AccountRole,
  InvoiceOrigin,
  InvoiceStatus,
  TripRole,
  canAcceptInvoice,
  canAdminCreateOnBehalf,
  canChangeAccountRole,
  canCreateAccount,
  canDeleteAccount,
  canUpdateAccountIdentity,
  canCreateCustomInvoice,
  canDeleteAdminInvoice,
  canCreateOwnInvoice,
  canEditInvoice,
  canForceExport,
  canReturnInvoice,
  canStandardExport,
  canCopyJourneyToPartnerDraft,
  canOfferCopySavedJourney,
  canDismissBacklogInvoice,
  canSubmitForReview,
  defaultInvoiceTitle,
  displayInvoiceTitle,
  canViewHistoryInvoice,
  canViewWorkingInvoice,
  crewDisplayOrder,
  exportHistoryLabel,
  formatDutyTotals,
  groupInvoicesByShift,
  firstBackwardsEvent,
  hoursFromEvents,
  stayOutPaidUntilOccurredAt,
  invoiceFillGuide,
  shouldWarnCarLayoutChange,
  carLayoutChangeNotice,
  personShiftInvoiceReady,
  isHomeBaseEvent,
  isFirstMovementOnlyEvent,
  planDraftEventSync,
  sortEventsForLeg,
  pickVisibleTransitEvents,
  applyJourneyCopy,
  kmFromEvents,
  KM_PAY_RATE_GBP,
  milesFromEvents,
  milesToKm,
  mileagePay,
  personDutyTotals,
  seatPayment,
  shiftSeatPayment,
  timePay,
  transitEventsForLeg,
  isVisibleTransitEvent,
  isLayoutLeftoverEvent,
  nextStatusAfterExport,
  serializeForCompare,
  staffInvoiceComplete,
  AssignmentStatus,
  type Assignment,
  type Invoice,
} from "../src";

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: "inv-1",
    origin: InvoiceOrigin.Staff,
    status: InvoiceStatus.Draft,
    tripId: "trip-1",
    assignmentId: "asg-1",
    ownerId: "user-1",
    ownerRole: TripRole.Driver,
    carPosition: "rear",
    tripLeg: 1,
    counterpartId: "user-2",
    counterpartName: "Alex Passenger",
    ownerName: "Dana Driver",
    tripReference: "A22040 // INTL-408",
    route: "Folkestone to Hounslow",
    jobDate: "2026-09-25",
    title: "25/09/2026 · Leg 1 · A22040 // INTL-408 · Folkestone to Hounslow",
    noExpenses: true,
    expenses: [],
    events: [
      {
        id: "e1",
        label: "On way",
        location: "Dover",
        occurredAt: "2026-09-25T19:33:00Z",
        odometer: 111564,
      },
    ],
    lastSubmittedSnapshot: null,
    returnReason: null,
    exportKind: null,
    exportedAt: null,
    hourlyRate: 18,
    ...overrides,
  };
}

const fieldUser = { id: "user-1", accountRole: AccountRole.Field };
const otherField = { id: "user-9", accountRole: AccountRole.Field };
const admin = { id: "admin-1", accountRole: AccountRole.Admin };

const liveAssignment: Assignment = {
  id: "asg-1",
  tripId: "trip-1",
  carId: "car-rear",
  userId: "user-1",
  tripRole: TripRole.Driver,
  status: AssignmentStatus.Live,
};

describe("accounts", () => {
  it("never promotes a field account to admin", () => {
    expect(canChangeAccountRole(AccountRole.Field, AccountRole.Admin)).toBe(false);
    expect(canChangeAccountRole(AccountRole.Admin, AccountRole.Field)).toBe(false);
  });

  it("only an admin can create admin or field accounts", () => {
    expect(canCreateAccount(AccountRole.Admin, AccountRole.Admin)).toBe(true);
    expect(canCreateAccount(AccountRole.Admin, AccountRole.Field)).toBe(true);
    expect(canCreateAccount(AccountRole.Field, AccountRole.Admin)).toBe(false);
  });

  it("lets an admin delete a field user, but not themselves or the last admin", () => {
    expect(
      canDeleteAccount({
        actor: admin,
        target: { id: "user-1", accountRole: AccountRole.Field },
        adminCount: 1,
      }),
    ).toEqual({ ok: true });
    expect(
      canDeleteAccount({
        actor: admin,
        target: { id: admin.id, accountRole: AccountRole.Admin },
        adminCount: 2,
      }),
    ).toEqual({ ok: false, reason: "You cannot delete your own login." });
    expect(
      canDeleteAccount({
        actor: admin,
        target: { id: "admin-2", accountRole: AccountRole.Admin },
        adminCount: 1,
      }),
    ).toEqual({ ok: false, reason: "Keep at least one admin." });
    expect(
      canDeleteAccount({
        actor: fieldUser,
        target: { id: "user-9", accountRole: AccountRole.Field },
        adminCount: 1,
      }),
    ).toEqual({ ok: false, reason: "Only an admin can delete an account." });
  });

  it("lets an admin change a field user's name and email, not another field user or an admin login", () => {
    expect(canUpdateAccountIdentity({ actor: admin, target: { accountRole: AccountRole.Field } })).toEqual({ ok: true });
    expect(canUpdateAccountIdentity({ actor: fieldUser, target: { accountRole: AccountRole.Field } }).ok).toBe(false);
    expect(canUpdateAccountIdentity({ actor: admin, target: { accountRole: AccountRole.Admin } }).ok).toBe(false);
  });
});

describe("staff completeness", () => {
  it("requires expenses or an explicit no-expenses declaration", () => {
    expect(staffInvoiceComplete(invoice({ noExpenses: false, expenses: [] }))).toBe(false);
    expect(staffInvoiceComplete(invoice({ noExpenses: true, expenses: [] }))).toBe(true);
    expect(staffInvoiceComplete(invoice({ noExpenses: true, counterpartId: null }))).toBe(true);
  });

  it("treats passenger and driver reports the same for times and odometer", () => {
    const passenger = invoice({
      ownerRole: TripRole.Passenger,
      ownerId: "user-2",
      counterpartId: "user-1",
      events: [
        {
          id: "e1",
          label: "On way",
          location: null,
          occurredAt: "2026-09-25T19:33:00Z",
          odometer: 111564,
        },
      ],
    });
    expect(staffInvoiceComplete(passenger)).toBe(true);
  });

  it("does not require home-base events until the last leg of the shift", () => {
    const journey = [
      { id: "e1", label: "UK team on way to location", location: "A", occurredAt: "2026-10-10T08:00:00", odometer: 10 },
      { id: "e2", label: "UK team arrived PUP", location: "B", occurredAt: "2026-10-10T09:00:00", odometer: 20 },
      { id: "e3", label: "UK team on route to DOP", location: "C", occurredAt: "2026-10-10T09:10:00", odometer: 21 },
      { id: "e4", label: "UK team arrived at DOP", location: "D", occurredAt: "2026-10-10T11:00:00", odometer: 80 },
      { id: "e5", label: "UK team heading back to base", location: null, occurredAt: null, odometer: null },
      { id: "e6", label: "UK team back at base", location: null, occurredAt: null, odometer: null },
    ];
    const draft = invoice({ noExpenses: true, events: journey });
    expect(staffInvoiceComplete(draft)).toBe(false);
    expect(staffInvoiceComplete(draft, { includeHomeBase: false })).toBe(true);
    expect(transitEventsForLeg(false)).toEqual([
      "UK team on way to location",
      "UK team arrived PUP",
      "UK team on route to DOP",
      "UK team arrived at DOP",
      "UK team finish task",
    ]);
    expect(transitEventsForLeg(true, { firstMovement: false })).toEqual([
      "UK team start task at PUP",
      "UK team on route to DOP",
      "UK team arrived at DOP",
      "UK team heading back to base",
      "UK team back at base",
    ]);
    expect(transitEventsForLeg(true)).toHaveLength(6);
    expect(isHomeBaseEvent("UK team back at base")).toBe(true);
    expect(isHomeBaseEvent("UK team arrived at DOP")).toBe(false);
    expect(isVisibleTransitEvent("UK team finish task", true, { firstMovement: true })).toBe(false);
    expect(isVisibleTransitEvent("UK team finish task", false, { firstMovement: true })).toBe(true);
    expect(isLayoutLeftoverEvent("UK team finish task", true, { firstMovement: true })).toBe(true);
    expect(isLayoutLeftoverEvent("UK team heading back to base", false, { firstMovement: true })).toBe(true);
    const homeFilled = journey.map((e, i) =>
      i >= 4 ? { ...e, occurredAt: `2026-10-10T1${i}:00:00`, odometer: 80 + i } : e,
    );
    expect(
      staffInvoiceComplete(
        invoice({
          noExpenses: true,
          events: [
            ...homeFilled,
            { id: "e7", label: "UK team finish task", location: null, occurredAt: null, odometer: null },
          ],
        }),
        { includeHomeBase: true, firstMovement: true },
      ),
    ).toBe(true);
    expect(invoiceFillGuide({ includeHomeBase: true, firstMovement: true, leg: 1, lastLeg: 1 }).kicker).toContain(
      "one report",
    );
    expect(invoiceFillGuide({ includeHomeBase: false, firstMovement: true, leg: 1, lastLeg: 2, nextReference: "A22361" }).body).toContain(
      "A22361",
    );
    expect(
      invoiceFillGuide({ includeHomeBase: true, firstMovement: false, leg: 2, lastLeg: 2 }).kicker,
    ).toContain("going home");
    expect(
      shouldWarnCarLayoutChange({
        includeHomeBase: false,
        firstMovement: true,
        hasFinishTask: false,
        hasHomeBaseRows: true,
        hasOnWay: true,
        hasStartAtPuP: false,
        crewHadStartedOrAccepted: true,
      }),
    ).toBe(true);
    expect(carLayoutChangeNotice({ includeHomeBase: false, nextReference: "A3" })).toContain("Finish task");
    expect(
      shouldWarnCarLayoutChange({
        includeHomeBase: true,
        firstMovement: true,
        hasFinishTask: true,
        hasHomeBaseRows: false,
        hasOnWay: true,
        hasStartAtPuP: false,
        crewHadStartedOrAccepted: true,
      }),
    ).toBe(true);
    expect(
      shouldWarnCarLayoutChange({
        includeHomeBase: false,
        firstMovement: true,
        hasFinishTask: true,
        hasHomeBaseRows: false,
        hasOnWay: true,
        hasStartAtPuP: false,
        crewHadStartedOrAccepted: true,
      }),
    ).toBe(false);
    expect(
      shouldWarnCarLayoutChange({
        includeHomeBase: true,
        firstMovement: true,
        hasFinishTask: false,
        hasHomeBaseRows: true,
        hasOnWay: false,
        hasStartAtPuP: true,
        crewHadStartedOrAccepted: true,
      }),
    ).toBe(true);
    expect(carLayoutChangeNotice({ includeHomeBase: true, firstMovement: true })).toContain("returns to base");
  });

  it("puts finish task after arrived at DOP when a last-leg draft becomes overnight", () => {
    const existing = [
      { id: "a", label: "UK team on way to location" },
      { id: "b", label: "UK team arrived PUP" },
      { id: "c", label: "UK team on route to DOP" },
      { id: "d", label: "UK team arrived at DOP" },
      { id: "e", label: "UK team heading back to base" },
      { id: "f", label: "UK team back at base" },
    ];
    const plan = planDraftEventSync(existing, false, { firstMovement: false });
    expect(plan.inserts).toEqual([
      { label: "UK team start task at PUP", sort_order: 0 },
      { label: "UK team finish task", sort_order: 3 },
    ]);
    expect(plan.updates.find((u) => u.id === "d")?.sort_order).toBe(2);
    expect(plan.updates.find((u) => u.id === "e")?.sort_order).toBeGreaterThan(3);
    const merged = [
      ...existing.map((row) => ({ ...row, sort_order: plan.updates.find((u) => u.id === row.id)!.sort_order })),
      ...plan.inserts.map((row, i) => ({ id: `n${i}`, label: row.label, sort_order: row.sort_order })),
    ];
    const visible = sortEventsForLeg(
      merged.filter((e) => !isHomeBaseEvent(e.label) && !isFirstMovementOnlyEvent(e.label)),
      false,
      { firstMovement: false },
    ).map((e) => e.label);
    expect(visible).toEqual([
      "UK team start task at PUP",
      "UK team on route to DOP",
      "UK team arrived at DOP",
      "UK team finish task",
    ]);
    expect(
      pickVisibleTransitEvents(
        [
          ...merged,
          { id: "dup", label: "UK team on route to DOP", sort_order: 1 },
          { id: "old", label: "UK team on route to DoP", sort_order: 1 },
        ],
        false,
        { firstMovement: false },
      ).map((e) => e.label),
    ).toEqual([
      "UK team start task at PUP",
      "UK team on route to DOP",
      "UK team arrived at DOP",
      "UK team finish task",
    ]);
  });
});

describe("journey copy and backlog", () => {
  it("lets a passenger overwrite a driver's draft journey only", () => {
    const from = invoice({ ownerId: "user-2", ownerRole: TripRole.Passenger, counterpartId: "user-1" });
    const partner = invoice({ ownerId: "user-1", status: InvoiceStatus.Draft });
    expect(
      canCopyJourneyToPartnerDraft({
        actor: { id: "user-2", accountRole: AccountRole.Field },
        from,
        partner,
      }),
    ).toBe(true);
    expect(
      canCopyJourneyToPartnerDraft({
        actor: { id: "user-2", accountRole: AccountRole.Field },
        from,
        partner: { ...partner, status: InvoiceStatus.InReview },
      }),
    ).toBe(false);
    expect(canOfferCopySavedJourney(false).ok).toBe(false);
    expect(canOfferCopySavedJourney(true)).toEqual({ ok: true });
    expect(canOfferCopySavedJourney(true, { driverCopyable: false }).ok).toBe(false);
    expect(canOfferCopySavedJourney(true, { driverCopyable: false }).reason).toContain("already sent");
    expect(canOfferCopySavedJourney(true, { driverCopyable: true })).toEqual({ ok: true });
    expect(
      canCopyJourneyToPartnerDraft({
        actor: { id: "user-2", accountRole: AccountRole.Field },
        from: { ...from, status: InvoiceStatus.Returned },
        partner: { ...partner, status: InvoiceStatus.Returned },
      }),
    ).toBe(true);
  });

  it("copies a returned later-leg PUP onto the driver’s start card, not a leftover arrived PUP", () => {
    const source = [
      { label: "UK team arrived PUP", location: "Hotel", occurredAt: "2026-10-12T07:00:00Z", odometer: 10 },
      { label: "UK team on route to DOP", location: "A1", occurredAt: "2026-10-12T08:00:00Z", odometer: 40 },
      { label: "UK team arrived at DOP", location: "Studio", occurredAt: "2026-10-12T09:00:00Z", odometer: 80 },
      { label: "UK team finish task", location: "Hotel", occurredAt: "2026-10-12T22:00:00Z", odometer: 90 },
    ];
    const dest = transitEventsForLeg(false, { firstMovement: false }).map((label) => ({
      label,
      location: null,
      occurredAt: null,
      odometer: null,
    }));
    const copied = applyJourneyCopy(dest, source);
    expect(copied.map((e) => e.label)).toEqual([
      "UK team start task at PUP",
      "UK team on route to DOP",
      "UK team arrived at DOP",
      "UK team finish task",
    ]);
    expect(copied[0]).toMatchObject({ location: "Hotel", occurredAt: "2026-10-12T07:00:00Z", odometer: 10 });
    expect(copied[1]).toMatchObject({ location: "A1", odometer: 40 });
    expect(copied[3]).toMatchObject({ location: "Hotel", odometer: 90 });
  });

  it("copies start-at-PUP onto a first-movement driver’s arrived PUP", () => {
    const source = [
      { label: "UK team start task at PUP", location: "PUP", occurredAt: "2026-10-12T07:00:00Z", odometer: 1 },
      { label: "UK team on route to DOP", location: "Road", occurredAt: "2026-10-12T08:00:00Z", odometer: 2 },
    ];
    const dest = [
      { label: "UK team on way to location", location: null, occurredAt: null, odometer: null },
      { label: "UK team arrived PUP", location: null, occurredAt: null, odometer: null },
      { label: "UK team on route to DOP", location: null, occurredAt: null, odometer: null },
    ];
    const copied = applyJourneyCopy(dest, source);
    expect(copied[0]).toMatchObject({ label: "UK team on way to location", location: "PUP", odometer: 1 });
    expect(copied[1]).toMatchObject({ label: "UK team arrived PUP", location: "PUP", odometer: 1 });
    expect(copied[2]).toMatchObject({ location: "Road", odometer: 2 });
  });

  it("lets the owner dismiss a leftover backlog draft after the job ended", () => {
    expect(
      canDismissBacklogInvoice({
        actor: fieldUser,
        invoice: invoice(),
        assignmentStatus: "completed",
        dismissed: false,
      }),
    ).toBe(true);
    expect(
      canDismissBacklogInvoice({
        actor: fieldUser,
        invoice: invoice({ status: InvoiceStatus.InReview }),
        assignmentStatus: "completed",
        dismissed: false,
      }),
    ).toBe(false);
    expect(
      canDismissBacklogInvoice({
        actor: fieldUser,
        invoice: invoice(),
        assignmentStatus: "custom",
        dismissed: false,
      }),
    ).toBe(true);
  });

  it("builds the default title from date, leg and reference, not the route", () => {
    expect(
      defaultInvoiceTitle({
        jobDate: "2026-09-25",
        leg: 1,
        reference: "A22040 // INTL-408",
        route: "Folkestone to Hounslow",
      }),
    ).toBe("25/09/2026 · Leg 1 · A22040 // INTL-408");
  });

  it("strips a stored route off the title when the route is shown underneath", () => {
    expect(
      displayInvoiceTitle("25/09/2026 · Leg 1 · A22040 // INTL-408 · Folkestone to Hounslow", {
        jobDate: "2026-09-25",
        leg: 1,
        reference: "A22040 // INTL-408",
        route: "Folkestone to Hounslow",
      }),
    ).toBe("25/09/2026 · Leg 1 · A22040 // INTL-408");
  });
});

describe("hours", () => {
  it("derives billable hours from first to last event (completed Hounslow example)", () => {
    expect(
      hoursFromEvents([
        { occurredAt: "2026-09-25T19:33:00Z" },
        { occurredAt: "2026-09-26T04:38:00Z" },
      ]),
    ).toBe(9.08);
    expect(timePay(9.08, 18)).toBe(163.44);
    expect(timePay(9.08, null)).toBeNull();
  });

  it("keeps a stay-out report on the clock until the next start at PUP", () => {
    const finish = "2026-10-10T22:00:00Z";
    const nextPup = "2026-10-11T07:30:00Z";
    expect(
      hoursFromEvents(
        [
          { occurredAt: "2026-10-10T08:00:00Z" },
          { occurredAt: finish },
        ],
        nextPup,
      ),
    ).toBe(23.5);
    expect(
      hoursFromEvents(
        [
          { occurredAt: "2026-10-10T08:00:00Z" },
          { occurredAt: finish },
        ],
        null,
      ),
    ).toBe(14);
    expect(
      stayOutPaidUntilOccurredAt({
        includeHomeBase: false,
        jobDate: "2026-10-10",
        tripLeg: 1,
        laterReports: [
          {
            jobDate: "2026-10-11",
            tripLeg: 2,
            events: [{ label: "UK team start task at PUP", occurred_at: nextPup }],
          },
        ],
      }),
    ).toBe(nextPup);
    expect(
      stayOutPaidUntilOccurredAt({
        includeHomeBase: true,
        jobDate: "2026-10-10",
        tripLeg: 1,
        laterReports: [
          {
            jobDate: "2026-10-11",
            tripLeg: 2,
            events: [{ label: "UK team start task at PUP", occurredAt: nextPup }],
          },
        ],
      }),
    ).toBeNull();
  });

  it("counts miles from first to last odometer reading, and km only for export", () => {
    expect(milesFromEvents([{ odometer: 111564 }, { odometer: 111600 }, { odometer: 111720 }])).toBe(156);
    expect(kmFromEvents([{ odometer: 111564 }, { odometer: 111600 }, { odometer: 111720 }])).toBe(milesToKm(156));
    expect(milesFromEvents([{ odometer: 10 }])).toBe(null);
  });

  it("pays mileage to the driver of that car only, at the company km rate", () => {
    expect(KM_PAY_RATE_GBP).toBe(0.3);
    expect(mileagePay(326, TripRole.Driver)).toBe(97.8);
    expect(mileagePay(326, TripRole.Passenger)).toBeNull();
    expect(mileagePay(null, TripRole.Driver)).toBeNull();
    const driver = seatPayment({
      hours: 5.72,
      hourlyRate: 14,
      miles: 202.57,
      ownerRole: TripRole.Driver,
      expenses: 0,
    });
    expect(driver.timePay).toBe(80.08);
    expect(driver.km).toBe(milesToKm(202.57));
    expect(driver.mileagePay).toBe(mileagePay(driver.km, TripRole.Driver));
    expect(driver.owed).toBe(80.08 + (driver.mileagePay ?? 0));
    const passenger = seatPayment({
      hours: 5.72,
      hourlyRate: 14,
      miles: 202.57,
      ownerRole: TripRole.Passenger,
      expenses: 12,
    });
    expect(passenger.mileagePay).toBeNull();
    expect(passenger.owed).toBe(92.08);
  });

  it("totals one person across legs, with mileage only for driving", () => {
    const shift = shiftSeatPayment([
      { hours: 5, miles: 100, hourlyRate: 14, ownerRole: TripRole.Driver, expenses: 3 },
      { hours: 4, miles: 40, hourlyRate: 14, ownerRole: TripRole.Driver, expenses: 1 },
    ]);
    expect(shift.hours).toBe(9);
    expect(shift.miles).toBe(140);
    expect(shift.expenses).toBe(4);
    const passengerShift = shiftSeatPayment([
      { hours: 5, miles: 100, hourlyRate: 14, ownerRole: TripRole.Passenger, expenses: 8 },
    ]);
    expect(passengerShift.mileagePay).toBeNull();
    expect(passengerShift.owed).toBe(78);
  });

  it("pays each leg at its own rate when the rate changed mid-shift", () => {
    const shift = shiftSeatPayment([
      { hours: 5, miles: null, hourlyRate: 14, ownerRole: TripRole.Passenger, expenses: 0 },
      { hours: 4, miles: null, hourlyRate: 16, ownerRole: TripRole.Passenger, expenses: 2 },
    ]);
    expect(shift.hourlyRate).toBeNull();
    expect(shift.timePay).toBe(134);
    expect(shift.owed).toBe(136);
  });

  it("reads stored times as UK clock time, whatever zone suffix comes back", () => {
    const typed = hoursFromEvents([{ occurredAt: "2026-07-01T08:00:00" }], "2026-07-01T17:30:00+00:00");
    expect(typed).toBe(9.5);
    expect(hoursFromEvents([{ occurredAt: "2026-10-25T00:00:00" }, { occurredAt: "2026-10-25T06:00:00" }])).toBe(7);
    expect(hoursFromEvents([{ occurredAt: "2026-03-29T00:00:00" }, { occurredAt: "2026-03-29T06:00:00" }])).toBe(5);
    expect(hoursFromEvents([{ occurredAt: "2026-01-10 22:00:00+00" }, { occurredAt: "2026-01-11T02:00:00Z" }])).toBe(4);
  });

  it("will not send a journey whose times go backwards (after midnight on the job date)", () => {
    const overnight = invoice({
      events: [
        { id: "a", label: "On way", location: "Dover", occurredAt: "2026-09-25T22:00:00", odometer: 1 },
        { id: "b", label: "Home base", location: "Hounslow", occurredAt: "2026-09-25T02:00:00", odometer: 50 },
      ],
    });
    expect(firstBackwardsEvent(overnight.events)).toEqual({ index: 1, label: "Home base" });
    expect(
      firstBackwardsEvent([
        { label: "On way", occurredAt: "2026-09-25T22:00:00" },
        { label: "Home base", occurredAt: "2026-09-26T02:00:00" },
      ]),
    ).toBeNull();
    const res = canSubmitForReview(fieldUser, overnight);
    expect(res.ok).toBe(false);
    if (!res.ok && res.reason !== "Invoice is incomplete.") expect(res.reason).toMatch(/Home base is earlier/);
    expect(canSubmitForReview(fieldUser, invoice({ noExpenses: false, expenses: [{ id: "x", occurredAt: null, details: "Fuel", location: null, amount: -5 }] })).ok).toBe(false);
  });

  it("groups reports by shift and totals hours and miles per person across legs", () => {
    const danaL1 = {
      id: "i1",
      shiftId: "s1",
      tripLeg: 1,
      jobDate: "2026-10-10",
      tripReference: "A",
      ownerKey: "dana",
      ownerName: "Dana",
      hours: 8,
      miles: 100,
    };
    const danaL2 = { ...danaL1, id: "i2", tripLeg: 2, jobDate: "2026-10-11", tripReference: "B", hours: 4.5, miles: 40 };
    const alexL1 = { ...danaL1, id: "i3", ownerKey: "alex", ownerName: "Alex", hours: 7, miles: 90 };
    const other = { ...danaL1, id: "i4", shiftId: "s2", tripReference: "C", hours: 2, miles: 10 };
    const grouped = groupInvoicesByShift([danaL2, alexL1, danaL1, other]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].legs.map((l) => l.leg)).toEqual([1, 2]);
    expect(grouped[0].invoices.map((i) => i.tripLeg)).toEqual([1, 1, 2]);
    const reversedDates = groupInvoicesByShift([
      { ...danaL2, jobDate: "2026-10-09" },
      { ...danaL1, jobDate: "2026-10-11" },
    ]);
    expect(reversedDates[0].invoices.map((i) => i.tripLeg)).toEqual([1, 2]);
    expect(reversedDates[0].legs.map((l) => l.leg)).toEqual([1, 2]);
    expect(personDutyTotals([danaL1, danaL2, alexL1])).toEqual([
      { ownerKey: "alex", ownerName: "Alex", hours: 7, miles: 90 },
      { ownerKey: "dana", ownerName: "Dana", hours: 12.5, miles: 140 },
    ]);
    expect(formatDutyTotals(grouped[0].totals)).toContain("Dana 12.5h · 140 mi");
    expect(grouped[0].legs[0].totals.find((t) => t.ownerKey === "dana")?.hours).toBe(8);
  });

  it("holds the final shift invoice until remaining assigned legs are accepted, unless they dropped off", () => {
    const assignments = [
      { tripId: "t1", userId: "dana", status: AssignmentStatus.Completed },
      { tripId: "t2", userId: "dana", status: AssignmentStatus.PendingAccept },
    ];
    const onlyFirst = [{ tripId: "t1", ownerId: "dana", status: InvoiceStatus.Accepted }];
    expect(personShiftInvoiceReady({ userId: "dana", assignments, invoices: onlyFirst })).toBe(false);
    expect(
      personShiftInvoiceReady({
        userId: "dana",
        assignments: [assignments[0]],
        invoices: onlyFirst,
      }),
    ).toBe(true);
    expect(
      personShiftInvoiceReady({
        userId: "dana",
        assignments: [
          assignments[0],
          { tripId: "t2", userId: "dana", status: AssignmentStatus.Forfeited },
        ],
        invoices: onlyFirst,
      }),
    ).toBe(true);
    expect(
      personShiftInvoiceReady({
        userId: "dana",
        assignments: [
          ...assignments,
          { tripId: "other-shift", userId: "dana", status: AssignmentStatus.PendingAccept },
        ],
        invoices: onlyFirst,
        tripIds: ["t1"],
      }),
    ).toBe(true);
  });
});

describe("visibility", () => {
  it("hides another person's invoices", () => {
    expect(canViewWorkingInvoice(otherField, invoice())).toBe(false);
    expect(canEditInvoice(otherField, invoice())).toBe(false);
  });

  it("hides admin-origin invoices from the working list", () => {
    const adminInvoice = invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Draft });
    expect(canViewWorkingInvoice(fieldUser, adminInvoice)).toBe(false);
    expect(canEditInvoice(fieldUser, adminInvoice)).toBe(false);
  });

  it("shows exported history only to the owner, including force-exported admin invoices", () => {
    const exported = invoice({
      origin: InvoiceOrigin.Admin,
      status: InvoiceStatus.Exported,
      exportKind: "forced",
    });
    expect(canViewHistoryInvoice(fieldUser, exported)).toBe(true);
    expect(canViewHistoryInvoice(otherField, exported)).toBe(false);
    expect(canViewWorkingInvoice(fieldUser, exported)).toBe(false);
    expect(exportHistoryLabel(exported)).toBe("Force exported");
  });

  it("does not put accepted-but-not-exported invoices in history", () => {
    const accepted = invoice({ status: InvoiceStatus.Accepted });
    expect(canViewWorkingInvoice(fieldUser, accepted)).toBe(true);
    expect(canViewHistoryInvoice(fieldUser, accepted)).toBe(false);
  });
});

describe("review lifecycle", () => {
  it("lets the owner submit a complete staff invoice", () => {
    expect(canSubmitForReview(fieldUser, invoice())).toEqual({ ok: true });
  });

  it("blocks unchanged returned invoices", () => {
    const returned = invoice({ status: InvoiceStatus.Returned });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    expect(canSubmitForReview(fieldUser, returned)).toEqual({
      ok: false,
      reason: "Returned invoices cannot be resubmitted unchanged.",
    });
  });

  it("allows resubmit after a real change", () => {
    const returned = invoice({ status: InvoiceStatus.Returned, route: "Old route" });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    const changed = { ...returned, route: "New route" };
    expect(canSubmitForReview(fieldUser, changed)).toEqual({ ok: true });
  });

  it("does not allow force-export of staff invoices", () => {
    const inReview = invoice({ status: InvoiceStatus.InReview });
    expect(canForceExport(admin, inReview)).toBe(false);
    expect(canReturnInvoice(admin, inReview)).toBe(true);
    expect(canAcceptInvoice(admin, inReview)).toBe(true);
    expect(canStandardExport(admin, invoice({ status: InvoiceStatus.Accepted }))).toBe(true);
  });

  it("only force-exports admin-origin invoices", () => {
    const custom = invoice({
      origin: InvoiceOrigin.Admin,
      status: InvoiceStatus.Draft,
      noExpenses: false,
      expenses: [],
    });
    expect(canForceExport(admin, custom)).toBe(true);
    expect(canForceExport(fieldUser, custom)).toBe(false);
    expect(canStandardExport(admin, custom)).toBe(false);
    expect(nextStatusAfterExport(custom)).toEqual({ status: InvoiceStatus.Exported, exportKind: "forced" });
  });

  it("never lets field users export", () => {
    expect(canStandardExport(fieldUser, invoice({ status: InvoiceStatus.Accepted }))).toBe(false);
    expect(canForceExport(fieldUser, invoice({ origin: InvoiceOrigin.Admin }))).toBe(false);
  });

  it("only lets field users create an invoice on a live or completed trip", () => {
    expect(canCreateOwnInvoice(fieldUser, liveAssignment)).toBe(true);
    expect(canCreateOwnInvoice(fieldUser, { ...liveAssignment, status: AssignmentStatus.Completed })).toBe(true);
    expect(
      canCreateOwnInvoice(fieldUser, { ...liveAssignment, status: AssignmentStatus.Accepted }),
    ).toBe(false);
    expect(canCreateOwnInvoice(admin, liveAssignment)).toBe(false);
  });

  it("lets a field user create a custom invoice without a live trip", () => {
    expect(canCreateCustomInvoice(fieldUser)).toBe(true);
    expect(canCreateCustomInvoice(admin)).toBe(false);
    expect(
      canSubmitForReview(fieldUser, invoice({ tripId: null, assignmentId: null })),
    ).toEqual({ ok: true });
  });
});

describe("presentation", () => {
  it("puts the invoice owner first", () => {
    const driverInvoice = crewDisplayOrder(invoice());
    expect(driverInvoice.primary).toEqual({ name: "Dana Driver", role: TripRole.Driver });
    expect(driverInvoice.secondary?.role).toBe(TripRole.Passenger);

    const passengerInvoice = crewDisplayOrder(
      invoice({
        ownerRole: TripRole.Passenger,
        ownerName: "Alex Passenger",
        counterpartName: "Dana Driver",
      }),
    );
    expect(passengerInvoice.primary).toEqual({ name: "Alex Passenger", role: TripRole.Passenger });
    expect(passengerInvoice.secondary?.role).toBe(TripRole.Driver);
  });
});

describe("provisioning", () => {
  it("allows admin to create an invoice on behalf of a trip seat", () => {
    expect(canAdminCreateOnBehalf(admin, TripRole.Driver)).toBe(true);
    expect(canAdminCreateOnBehalf(fieldUser, TripRole.Passenger)).toBe(false);
  });

  it("lets admin edit an admin-origin invoice until it is force-exported", () => {
    const adminDraft = invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Draft });
    expect(canEditInvoice(admin, adminDraft)).toBe(true);
    expect(canEditInvoice(fieldUser, adminDraft)).toBe(false);
    expect(canEditInvoice(admin, invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Exported }))).toBe(false);
  });

  it("lets admin delete admin-origin invoices, including after export, but not staff reports", () => {
    expect(canDeleteAdminInvoice(admin, invoice({ origin: InvoiceOrigin.Admin }))).toBe(true);
    expect(canDeleteAdminInvoice(admin, invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Exported }))).toBe(true);
    expect(canDeleteAdminInvoice(fieldUser, invoice({ origin: InvoiceOrigin.Admin }))).toBe(false);
    expect(canDeleteAdminInvoice(admin, invoice({ origin: InvoiceOrigin.Staff, status: InvoiceStatus.Accepted }))).toBe(false);
  });
});

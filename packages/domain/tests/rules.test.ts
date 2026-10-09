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
  canCreateCustomInvoice,
  canCreateOwnInvoice,
  canEditInvoice,
  canForceExport,
  canReturnInvoice,
  canStandardExport,
  canCopyJourneyToPartnerDraft,
  canDismissBacklogInvoice,
  canSubmitForReview,
  defaultInvoiceTitle,
  canViewHistoryInvoice,
  canViewWorkingInvoice,
  crewDisplayOrder,
  exportHistoryLabel,
  hoursFromEvents,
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
        mileagePhotoPath: "photos/1.jpg",
      },
    ],
    lastSubmittedSnapshot: null,
    returnReason: null,
    exportKind: null,
    exportedAt: null,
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
});

describe("staff completeness", () => {
  it("requires expenses or an explicit no-expenses declaration", () => {
    expect(staffInvoiceComplete(invoice({ noExpenses: false, expenses: [] }), { requireMileagePhotos: true })).toBe(
      false,
    );
    expect(staffInvoiceComplete(invoice({ noExpenses: true, expenses: [] }), { requireMileagePhotos: true })).toBe(
      true,
    );
    expect(
      staffInvoiceComplete(invoice({ noExpenses: true, counterpartId: null }), { requireMileagePhotos: false }),
    ).toBe(true);
  });

  it("does not require mileage photos on passenger invoices", () => {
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
          mileagePhotoPath: null,
        },
      ],
    });
    expect(staffInvoiceComplete(passenger, { requireMileagePhotos: true })).toBe(true);
  });

  it("can require driver mileage photos without blocking the first core slice when disabled", () => {
    const missingPhoto = invoice({
      events: [
        {
          id: "e1",
          label: "On way",
          location: "Dover",
          occurredAt: "2026-09-25T19:33:00Z",
          odometer: 1,
          mileagePhotoPath: null,
        },
      ],
    });
    expect(staffInvoiceComplete(missingPhoto, { requireMileagePhotos: false })).toBe(true);
    expect(staffInvoiceComplete(missingPhoto, { requireMileagePhotos: true })).toBe(false);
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

  it("builds the default title from date, leg, reference and route", () => {
    expect(
      defaultInvoiceTitle({
        jobDate: "2026-09-25",
        leg: 1,
        reference: "A22040 // INTL-408",
        route: "Folkestone to Hounslow",
      }),
    ).toBe("25/09/2026 · Leg 1 · A22040 // INTL-408 · Folkestone to Hounslow");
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
    expect(canSubmitForReview(fieldUser, invoice(), { requireMileagePhotos: true })).toEqual({ ok: true });
  });

  it("blocks unchanged returned invoices", () => {
    const returned = invoice({ status: InvoiceStatus.Returned });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    expect(canSubmitForReview(fieldUser, returned, { requireMileagePhotos: true })).toEqual({
      ok: false,
      reason: "Returned invoices cannot be resubmitted unchanged.",
    });
  });

  it("allows resubmit after a real change", () => {
    const returned = invoice({ status: InvoiceStatus.Returned, route: "Old route" });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    const changed = { ...returned, route: "New route" };
    expect(canSubmitForReview(fieldUser, changed, { requireMileagePhotos: true })).toEqual({ ok: true });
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
      canSubmitForReview(fieldUser, invoice({ tripId: null, assignmentId: null }), { requireMileagePhotos: false }),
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
});

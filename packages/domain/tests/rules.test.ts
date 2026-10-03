import { describe, expect, it } from "vitest";
import {
  InvoiceOrigin,
  InvoiceStatus,
  UserRole,
  canAcceptInvoice,
  canAdminCreateOnBehalf,
  canChangeRole,
  canCreateRole,
  canEditInvoice,
  canForceExport,
  canReturnInvoice,
  canStandardExport,
  canSubmitForReview,
  canViewHistoryInvoice,
  canViewWorkingInvoice,
  crewDisplayOrder,
  exportHistoryLabel,
  nextStatusAfterExport,
  serializeForCompare,
  staffInvoiceComplete,
  type Invoice,
} from "../src";

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: "inv-1",
    origin: InvoiceOrigin.Staff,
    status: InvoiceStatus.Draft,
    ownerId: "driver-1",
    ownerRole: UserRole.Driver,
    counterpartId: "passenger-1",
    counterpartName: "Alex Passenger",
    ownerName: "Dana Driver",
    tripReference: "TR-100",
    route: "Base to client",
    jobDate: "2026-10-03",
    noExpenses: true,
    expenses: [],
    events: [
      {
        id: "e1",
        label: "On way",
        location: "Base",
        occurredAt: "2026-10-03T08:00:00Z",
        odometer: 12000,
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

describe("roles", () => {
  it("never promotes a driver or passenger to admin", () => {
    expect(canChangeRole(UserRole.Driver, UserRole.Admin)).toBe(false);
    expect(canChangeRole(UserRole.Passenger, UserRole.Admin)).toBe(false);
    expect(canChangeRole(UserRole.Admin, UserRole.Driver)).toBe(false);
  });

  it("only an admin can create any role", () => {
    expect(canCreateRole(UserRole.Admin, UserRole.Admin)).toBe(true);
    expect(canCreateRole(UserRole.Admin, UserRole.Driver)).toBe(true);
    expect(canCreateRole(UserRole.Driver, UserRole.Admin)).toBe(false);
    expect(canCreateRole(UserRole.Passenger, UserRole.Driver)).toBe(false);
  });
});

describe("staff completeness", () => {
  it("requires expenses or an explicit no-expenses declaration", () => {
    expect(staffInvoiceComplete(invoice({ noExpenses: false, expenses: [] }), { requireMileagePhotos: true })).toBe(
      false,
    );
    expect(staffInvoiceComplete(invoice({ noExpenses: true, expenses: [] }), { requireMileagePhotos: true })).toBe(true);
  });

  it("does not require mileage photos on passenger invoices", () => {
    const passenger = invoice({
      ownerRole: UserRole.Passenger,
      ownerId: "passenger-1",
      events: [
        {
          id: "e1",
          label: "On way",
          location: null,
          occurredAt: "2026-10-03T08:00:00Z",
          odometer: null,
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
          location: "Base",
          occurredAt: "2026-10-03T08:00:00Z",
          odometer: 1,
          mileagePhotoPath: null,
        },
      ],
    });
    expect(staffInvoiceComplete(missingPhoto, { requireMileagePhotos: false })).toBe(true);
    expect(staffInvoiceComplete(missingPhoto, { requireMileagePhotos: true })).toBe(false);
  });
});

describe("visibility", () => {
  const driver = { id: "driver-1", role: UserRole.Driver };
  const other = { id: "driver-2", role: UserRole.Driver };

  it("hides another person's invoices", () => {
    expect(canViewWorkingInvoice(other, invoice())).toBe(false);
    expect(canEditInvoice(other, invoice())).toBe(false);
  });

  it("hides admin-origin invoices from the working list", () => {
    const adminInvoice = invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Draft });
    expect(canViewWorkingInvoice(driver, adminInvoice)).toBe(false);
    expect(canEditInvoice(driver, adminInvoice)).toBe(false);
  });

  it("shows exported history only to the owner, including force-exported admin invoices", () => {
    const exported = invoice({
      origin: InvoiceOrigin.Admin,
      status: InvoiceStatus.Exported,
      exportKind: "forced",
    });
    expect(canViewHistoryInvoice(driver, exported)).toBe(true);
    expect(canViewHistoryInvoice(other, exported)).toBe(false);
    expect(canViewWorkingInvoice(driver, exported)).toBe(false);
    expect(exportHistoryLabel(exported)).toBe("Force exported");
  });

  it("does not put accepted-but-not-exported invoices in history", () => {
    const accepted = invoice({ status: InvoiceStatus.Accepted });
    expect(canViewWorkingInvoice(driver, accepted)).toBe(true);
    expect(canViewHistoryInvoice(driver, accepted)).toBe(false);
  });
});

describe("review lifecycle", () => {
  const driver = { id: "driver-1", role: UserRole.Driver };
  const admin = { id: "admin-1", role: UserRole.Admin };

  it("lets the owner submit a complete staff invoice", () => {
    expect(canSubmitForReview(driver, invoice(), { requireMileagePhotos: true })).toEqual({ ok: true });
  });

  it("blocks unchanged returned invoices", () => {
    const returned = invoice({ status: InvoiceStatus.Returned });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    expect(canSubmitForReview(driver, returned, { requireMileagePhotos: true })).toEqual({
      ok: false,
      reason: "Returned invoices cannot be resubmitted unchanged.",
    });
  });

  it("allows resubmit after a real change", () => {
    const returned = invoice({ status: InvoiceStatus.Returned, route: "Old route" });
    returned.lastSubmittedSnapshot = serializeForCompare(returned);
    const changed = { ...returned, route: "New route" };
    expect(canSubmitForReview(driver, changed, { requireMileagePhotos: true })).toEqual({ ok: true });
  });

  it("does not allow force-export of staff invoices", () => {
    const inReview = invoice({ status: InvoiceStatus.InReview });
    expect(canForceExport(admin, inReview)).toBe(false);
    expect(canReturnInvoice(admin, inReview)).toBe(true);
    expect(canAcceptInvoice(admin, inReview)).toBe(true);
    expect(canStandardExport(admin, invoice({ status: InvoiceStatus.Accepted }))).toBe(true);
  });

  it("only force-exports admin-origin invoices", () => {
    const custom = invoice({ origin: InvoiceOrigin.Admin, status: InvoiceStatus.Draft, noExpenses: false, expenses: [] });
    expect(canForceExport(admin, custom)).toBe(true);
    expect(canForceExport(driver, custom)).toBe(false);
    expect(canStandardExport(admin, custom)).toBe(false);
    expect(nextStatusAfterExport(custom)).toEqual({ status: InvoiceStatus.Exported, exportKind: "forced" });
  });

  it("never lets field users export", () => {
    expect(canStandardExport(driver, invoice({ status: InvoiceStatus.Accepted }))).toBe(false);
    expect(canForceExport(driver, invoice({ origin: InvoiceOrigin.Admin }))).toBe(false);
  });
});

describe("presentation", () => {
  it("puts the invoice owner first", () => {
    const driverInvoice = crewDisplayOrder(invoice());
    expect(driverInvoice.primary).toEqual({ name: "Dana Driver", role: UserRole.Driver });
    expect(driverInvoice.secondary?.role).toBe(UserRole.Passenger);

    const passengerInvoice = crewDisplayOrder(
      invoice({
        ownerRole: UserRole.Passenger,
        ownerName: "Alex Passenger",
        counterpartName: "Dana Driver",
      }),
    );
    expect(passengerInvoice.primary).toEqual({ name: "Alex Passenger", role: UserRole.Passenger });
    expect(passengerInvoice.secondary?.role).toBe(UserRole.Driver);
  });
});

describe("provisioning", () => {
  it("allows admin to create an invoice on behalf of a field user", () => {
    expect(canAdminCreateOnBehalf({ id: "a", role: UserRole.Admin }, UserRole.Driver)).toBe(true);
    expect(canAdminCreateOnBehalf({ id: "d", role: UserRole.Driver }, UserRole.Passenger)).toBe(false);
  });
});

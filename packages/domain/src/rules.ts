/**
 * RARIRO OPS — permission and completeness rules
 *
 * Call these from API routes and clients. Do not re-implement in UI.
 * Tests in tests/rules.test.ts are the executable spec for a commercial sale.
 */

import {
  ExportKind,
  Invoice,
  InvoiceOrigin,
  InvoiceStatus,
  serializeForCompare,
} from "./invoice";
import { Actor, FieldRole, isAdmin, isFieldAccount, isFieldRole } from "./roles";
import { Assignment, canFileInvoiceOnTrip } from "./trip";

export function hasExpenseSection(invoice: Pick<Invoice, "noExpenses" | "expenses">): boolean {
  return invoice.noExpenses || invoice.expenses.length > 0;
}

export function driverEventsComplete(
  invoice: Pick<Invoice, "ownerRole" | "events">,
  options: { requireMileagePhotos: boolean },
): boolean {
  if (invoice.ownerRole !== "driver") return true;
  return invoice.events.every((event) => {
    const hasTime = Boolean(event.occurredAt);
    const hasOdometer = event.odometer !== null && event.odometer !== undefined;
    const hasPhoto = Boolean(event.mileagePhotoPath);
    if (!hasTime || !hasOdometer) return false;
    if (options.requireMileagePhotos && !hasPhoto) return false;
    return true;
  });
}

export function passengerEventsComplete(invoice: Pick<Invoice, "ownerRole" | "events">): boolean {
  if (invoice.ownerRole !== "passenger") return true;
  return invoice.events.every((event) => {
    const hasTime = Boolean(event.occurredAt);
    const hasOdometer = event.odometer !== null && event.odometer !== undefined;
    return hasTime && hasOdometer;
  });
}

export function staffInvoiceComplete(
  invoice: Pick<Invoice, "noExpenses" | "expenses" | "ownerRole" | "events" | "ownerId" | "counterpartId">,
  options: { requireMileagePhotos: boolean },
): boolean {
  if (!hasExpenseSection(invoice)) return false;
  if (invoice.counterpartId && invoice.counterpartId === invoice.ownerId) return false;
  return driverEventsComplete(invoice, options) && passengerEventsComplete(invoice);
}

export function canCreateOwnInvoice(actor: Actor, assignment?: Assignment): boolean {
  if (!isFieldAccount(actor.accountRole)) return false;
  if (!assignment) return false;
  return canFileInvoiceOnTrip(actor, assignment);
}

/** After dismiss, or for work with no live trip: a new staff draft, not an admin-origin invoice. */
export function canCreateCustomInvoice(actor: Actor): boolean {
  return isFieldAccount(actor.accountRole);
}

export function canAdminCreateOnBehalf(actor: Actor, ownerRole: FieldRole): boolean {
  return isAdmin(actor.accountRole) && isFieldRole(ownerRole);
}

export function canViewWorkingInvoice(
  actor: Actor,
  invoice: Pick<Invoice, "origin" | "status" | "ownerId">,
): boolean {
  if (isAdmin(actor.accountRole)) return true;
  if (invoice.origin !== InvoiceOrigin.Staff) return false;
  if (invoice.ownerId !== actor.id) return false;
  return (
    invoice.status === InvoiceStatus.Draft ||
    invoice.status === InvoiceStatus.InReview ||
    invoice.status === InvoiceStatus.Returned ||
    invoice.status === InvoiceStatus.Accepted
  );
}

export function canViewHistoryInvoice(actor: Actor, invoice: Pick<Invoice, "status" | "ownerId">): boolean {
  if (isAdmin(actor.accountRole)) return invoice.status === InvoiceStatus.Exported;
  return invoice.ownerId === actor.id && invoice.status === InvoiceStatus.Exported;
}

export function canEditInvoice(
  actor: Actor,
  invoice: Pick<Invoice, "origin" | "status" | "ownerId">,
): boolean {
  if (isAdmin(actor.accountRole)) {
    return invoice.origin === InvoiceOrigin.Admin && invoice.status !== InvoiceStatus.Exported;
  }
  if (!isFieldAccount(actor.accountRole)) return false;
  if (invoice.origin !== InvoiceOrigin.Staff) return false;
  if (invoice.ownerId !== actor.id) return false;
  return invoice.status === InvoiceStatus.Draft || invoice.status === InvoiceStatus.Returned;
}

export function canSubmitForReview(
  actor: Actor,
  invoice: Invoice,
  options: { requireMileagePhotos: boolean },
): { ok: true } | { ok: false; reason: string } {
  if (!isFieldAccount(actor.accountRole) || invoice.ownerId !== actor.id) {
    return { ok: false, reason: "Only the owner can submit this invoice." };
  }
  if (invoice.origin !== InvoiceOrigin.Staff) {
    return { ok: false, reason: "Admin invoices cannot be submitted for review." };
  }
  if (invoice.status !== InvoiceStatus.Draft && invoice.status !== InvoiceStatus.Returned) {
    return { ok: false, reason: "Invoice cannot be submitted in its current status." };
  }
  if (!staffInvoiceComplete(invoice, options)) {
    return { ok: false, reason: "Invoice is incomplete." };
  }
  if (invoice.status === InvoiceStatus.Returned) {
    const next = serializeForCompare(invoice);
    if (!invoice.lastSubmittedSnapshot || next === invoice.lastSubmittedSnapshot) {
      return { ok: false, reason: "Returned invoices cannot be resubmitted unchanged." };
    }
  }
  return { ok: true };
}

export function canReturnInvoice(actor: Actor, invoice: Pick<Invoice, "origin" | "status">): boolean {
  return (
    isAdmin(actor.accountRole) && invoice.origin === InvoiceOrigin.Staff && invoice.status === InvoiceStatus.InReview
  );
}

export function canAcceptInvoice(actor: Actor, invoice: Pick<Invoice, "origin" | "status">): boolean {
  return (
    isAdmin(actor.accountRole) && invoice.origin === InvoiceOrigin.Staff && invoice.status === InvoiceStatus.InReview
  );
}

export function canStandardExport(actor: Actor, invoice: Pick<Invoice, "origin" | "status">): boolean {
  return (
    isAdmin(actor.accountRole) &&
    invoice.origin === InvoiceOrigin.Staff &&
    invoice.status === InvoiceStatus.Accepted
  );
}

export function canForceExport(actor: Actor, invoice: Pick<Invoice, "origin" | "status">): boolean {
  return (
    isAdmin(actor.accountRole) &&
    invoice.origin === InvoiceOrigin.Admin &&
    invoice.status !== InvoiceStatus.Exported
  );
}

export function canExport(actor: Actor, invoice: Pick<Invoice, "origin" | "status">): boolean {
  return canStandardExport(actor, invoice) || canForceExport(actor, invoice);
}

export function nextStatusAfterExport(invoice: Pick<Invoice, "origin">): {
  status: typeof InvoiceStatus.Exported;
  exportKind: ExportKind;
} {
  return {
    status: InvoiceStatus.Exported,
    exportKind: invoice.origin === InvoiceOrigin.Admin ? ExportKind.Forced : ExportKind.Standard,
  };
}

export function canCreateUnlimitedInvoices(): boolean {
  return true;
}

export function canCopyJourneyToPartnerDraft(params: {
  actor: Actor;
  from: Pick<Invoice, "ownerId" | "ownerRole" | "status">;
  partner: Pick<Invoice, "ownerId" | "status">;
}): boolean {
  if (!isFieldAccount(params.actor.accountRole) || params.actor.id !== params.from.ownerId) return false;
  if (params.from.ownerRole !== "passenger") return false;
  if (params.from.ownerId === params.partner.ownerId) return false;
  const editable = (status: Invoice["status"]) =>
    status === InvoiceStatus.Draft || status === InvoiceStatus.Returned;
  return editable(params.from.status) && editable(params.partner.status);
}

export function canDismissBacklogInvoice(params: {
  actor: Actor;
  invoice: Pick<Invoice, "ownerId" | "status">;
  assignmentStatus: string;
  dismissed: boolean;
}): boolean {
  if (!isFieldAccount(params.actor.accountRole) || params.actor.id !== params.invoice.ownerId) return false;
  if (params.dismissed) return false;
  if (params.invoice.status !== InvoiceStatus.Draft && params.invoice.status !== InvoiceStatus.Returned) return false;
  if (!params.assignmentStatus || params.assignmentStatus === "custom") return true;
  return params.assignmentStatus === "completed" || params.assignmentStatus === "forfeited";
}

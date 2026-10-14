/**
 * RARIRO OPS — permission and completeness rules
 *
 * Call these from API routes and clients. Do not re-implement in UI.
 * Tests in tests/ are the executable spec. tests/ops-loop.test.ts is the job
 * a field crew actually runs; if it fails, fix the product before the screens.
 */

import {
  ExportKind,
  firstBackwardsEvent,
  Invoice,
  InvoiceOrigin,
  InvoiceStatus,
  pickVisibleTransitEvents,
  serializeForCompare,
} from "./invoice";
import { Actor, FieldRole, isAdmin, isFieldAccount, isFieldRole } from "./roles";
import { Assignment, canFileInvoiceOnTrip } from "./trip";

export function hasExpenseSection(invoice: Pick<Invoice, "noExpenses" | "expenses">): boolean {
  return invoice.noExpenses || invoice.expenses.length > 0;
}

export type InvoiceCompleteOpts = {
  /** Last leg of the shift, or a report with no shift. Earlier stay-out legs skip home base. */
  includeHomeBase?: boolean;
  /** Leg 1 (or a one-off report). Later legs skip “on the way to location”. */
  firstMovement?: boolean;
};

function eventTimeAndMilesFilled(event: Invoice["events"][number]): boolean {
  return Boolean(event.occurredAt) && event.odometer !== null && event.odometer !== undefined;
}

function requiredEventsComplete(
  events: Invoice["events"],
  includeHomeBase: boolean,
  firstMovement: boolean,
): boolean {
  const required = pickVisibleTransitEvents(events, includeHomeBase, { firstMovement }, eventTimeAndMilesFilled);
  if (required.length === 0) return false;
  return required.every(eventTimeAndMilesFilled);
}

export function driverEventsComplete(
  invoice: Pick<Invoice, "ownerRole" | "events">,
  opts: InvoiceCompleteOpts = {},
): boolean {
  if (invoice.ownerRole !== "driver") return true;
  return requiredEventsComplete(invoice.events, opts.includeHomeBase !== false, opts.firstMovement !== false);
}

export function passengerEventsComplete(
  invoice: Pick<Invoice, "ownerRole" | "events">,
  opts: InvoiceCompleteOpts = {},
): boolean {
  if (invoice.ownerRole !== "passenger") return true;
  return requiredEventsComplete(invoice.events, opts.includeHomeBase !== false, opts.firstMovement !== false);
}

export function staffInvoiceComplete(
  invoice: Pick<Invoice, "noExpenses" | "expenses" | "ownerRole" | "events" | "ownerId" | "counterpartId">,
  opts: InvoiceCompleteOpts = {},
): boolean {
  if (!hasExpenseSection(invoice)) return false;
  if (invoice.counterpartId && invoice.counterpartId === invoice.ownerId) return false;
  return driverEventsComplete(invoice, opts) && passengerEventsComplete(invoice, opts);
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
  opts: InvoiceCompleteOpts = {},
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
  if (!staffInvoiceComplete(invoice, opts)) {
    return { ok: false, reason: "Invoice is incomplete." };
  }
  const backwards = firstBackwardsEvent(invoice.events);
  if (backwards) {
    return {
      ok: false,
      reason: `${backwards.label} is earlier than the row before it. If it was after midnight, set its date to the next day.`,
    };
  }
  if (invoice.expenses.some((e) => !Number.isFinite(e.amount) || e.amount < 0)) {
    return { ok: false, reason: "Expense amounts must be £0 or more." };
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

/** Admin may remove an invoice they created. Field-filed reports cannot be deleted. */
export function canDeleteAdminInvoice(actor: Actor, invoice: Pick<Invoice, "origin">): boolean {
  return isAdmin(actor.accountRole) && invoice.origin === InvoiceOrigin.Admin;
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

/** Passenger must Save draft first. Copy then uses that saved journey, not unsaved fields. */
export function canOfferCopySavedJourney(
  savedDraft: boolean,
  opts?: { driverCopyable?: boolean; driverReady?: boolean },
): { ok: true } | { ok: false; reason: string } {
  if (opts?.driverReady) {
    return {
      ok: false,
      reason: "The driver has marked their report ready. Ask them to retract before you copy.",
    };
  }
  if (opts?.driverCopyable === false) {
    return {
      ok: false,
      reason: "The driver has already sent their report. Copy cannot change it.",
    };
  }
  if (!savedDraft) {
    return {
      ok: false,
      reason: "Save your draft first. Then copy that saved journey onto the driver’s report.",
    };
  }
  return { ok: true };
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

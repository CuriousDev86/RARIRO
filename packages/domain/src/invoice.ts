import { FieldRole, UserRole } from "./roles";

export const InvoiceOrigin = {
  Staff: "staff",
  Admin: "admin",
} as const;

export type InvoiceOrigin = (typeof InvoiceOrigin)[keyof typeof InvoiceOrigin];

export const InvoiceStatus = {
  Draft: "draft",
  InReview: "in_review",
  Returned: "returned",
  Accepted: "accepted",
  Exported: "exported",
} as const;

export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const ExportKind = {
  Standard: "standard",
  Forced: "forced",
} as const;

export type ExportKind = (typeof ExportKind)[keyof typeof ExportKind];

export const StaffWorkingStatuses: InvoiceStatus[] = [
  InvoiceStatus.Draft,
  InvoiceStatus.InReview,
  InvoiceStatus.Returned,
  InvoiceStatus.Accepted,
];

export const HistoryStatuses: InvoiceStatus[] = [InvoiceStatus.Exported];

export type CrewMember = {
  id: string;
  displayName: string;
  role: FieldRole;
};

export type InvoiceEvent = {
  id: string;
  label: string;
  location: string | null;
  occurredAt: string | null;
  odometer: number | null;
  mileagePhotoPath: string | null;
};

export type ExpenseLine = {
  id: string;
  occurredAt: string | null;
  details: string;
  location: string | null;
  amount: number;
};

export type Invoice = {
  id: string;
  origin: InvoiceOrigin;
  status: InvoiceStatus;
  ownerId: string;
  ownerRole: FieldRole;
  counterpartId: string | null;
  counterpartName: string | null;
  ownerName: string;
  tripReference: string | null;
  route: string | null;
  jobDate: string | null;
  noExpenses: boolean;
  expenses: ExpenseLine[];
  events: InvoiceEvent[];
  lastSubmittedSnapshot: string | null;
  returnReason: string | null;
  exportKind: ExportKind | null;
  exportedAt: string | null;
};

export const DEFAULT_DRIVER_EVENTS = [
  "On way to location",
  "Arrived pick-up (PuP)",
  "On route to drop-off (DoP)",
  "Arrived drop-off (DoP)",
  "Heading to home base",
  "At home base",
] as const;

export function displayStatus(status: InvoiceStatus): string {
  switch (status) {
    case InvoiceStatus.InReview:
      return "In review";
    case InvoiceStatus.Returned:
      return "Returned";
    case InvoiceStatus.Accepted:
      return "Accepted";
    case InvoiceStatus.Draft:
      return "Draft";
    case InvoiceStatus.Exported:
      return "Exported";
  }
}

export function exportHistoryLabel(invoice: Pick<Invoice, "exportKind">): string {
  return invoice.exportKind === ExportKind.Forced ? "Force exported" : "Exported";
}

/** Owner always listed first so the invoice cannot be mistaken for the other crew member. */
export function crewDisplayOrder(invoice: Pick<Invoice, "ownerName" | "ownerRole" | "counterpartName">): {
  primary: { name: string; role: FieldRole };
  secondary: { name: string; role: FieldRole } | null;
} {
  const otherRole: FieldRole =
    invoice.ownerRole === UserRole.Driver ? UserRole.Passenger : UserRole.Driver;
  return {
    primary: { name: invoice.ownerName, role: invoice.ownerRole },
    secondary: invoice.counterpartName
      ? { name: invoice.counterpartName, role: otherRole }
      : null,
  };
}

export function serializeForCompare(invoice: Pick<Invoice, "events" | "expenses" | "noExpenses" | "tripReference" | "route" | "jobDate" | "counterpartId">): string {
  return JSON.stringify({
    tripReference: invoice.tripReference,
    route: invoice.route,
    jobDate: invoice.jobDate,
    counterpartId: invoice.counterpartId,
    noExpenses: invoice.noExpenses,
    expenses: invoice.expenses.map((e) => ({
      occurredAt: e.occurredAt,
      details: e.details,
      location: e.location,
      amount: e.amount,
    })),
    events: invoice.events.map((e) => ({
      label: e.label,
      location: e.location,
      occurredAt: e.occurredAt,
      odometer: e.odometer,
      mileagePhotoPath: e.mileagePhotoPath,
    })),
  });
}

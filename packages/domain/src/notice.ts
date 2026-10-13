import { Actor, isAdmin, isFieldAccount } from "./roles";

export const NoticeKind = {
  InvoiceReturned: "invoice_returned",
  InvoiceExported: "invoice_exported",
} as const;

export type NoticeKind = (typeof NoticeKind)[keyof typeof NoticeKind];

export type InvoiceNotice = {
  userId: string;
  kind: NoticeKind;
};

export function canCreateInvoiceNotice(actor: Actor): boolean {
  return isAdmin(actor.accountRole);
}

export function canReadNotice(actor: Actor, notice: Pick<InvoiceNotice, "userId">): boolean {
  if (isAdmin(actor.accountRole)) return true;
  return isFieldAccount(actor.accountRole) && actor.id === notice.userId;
}

export function canMarkNoticeRead(actor: Actor, notice: Pick<InvoiceNotice, "userId">): boolean {
  return isFieldAccount(actor.accountRole) && actor.id === notice.userId;
}

export function buildInvoiceNotice(
  kind: NoticeKind,
  invoiceLabel: string,
  reason?: string | null,
  opts?: { shift?: boolean },
): { title: string; body: string; subject: string } {
  const label = invoiceLabel.trim() || "your transit report";
  if (kind === NoticeKind.InvoiceReturned) {
    const why = reason?.trim() ? ` Admin said: ${reason.trim()}` : "";
    return {
      title: "Report returned",
      subject: `RARIRO OPS: report returned — ${label}`,
      body: `${label} was returned. Update it and send it again.${why}`,
    };
  }
  if (opts?.shift) {
    return {
      title: "Shift invoice exported",
      subject: `RARIRO OPS: shift invoice exported — ${label}`,
      body: `${label} has been printed as one shift invoice. You can see Exported on Past jobs.`,
    };
  }
  return {
    title: "Report exported",
    subject: `RARIRO OPS: report exported — ${label}`,
    body: `${label} has been printed. You can see Exported on Past jobs.`,
  };
}

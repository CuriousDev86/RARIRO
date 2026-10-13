import { describe, expect, it } from "vitest";
import {
  AccountRole,
  NoticeKind,
  buildInvoiceNotice,
  canCreateInvoiceNotice,
  canMarkNoticeRead,
  canReadNotice,
} from "../src";

const fieldUser = { id: "user-1", accountRole: AccountRole.Field };
const otherField = { id: "user-9", accountRole: AccountRole.Field };
const admin = { id: "admin-1", accountRole: AccountRole.Admin };
const notice = { userId: "user-1", kind: NoticeKind.InvoiceReturned };

describe("invoice notices", () => {
  it("only lets admin create a notice for the owner", () => {
    expect(canCreateInvoiceNotice(admin)).toBe(true);
    expect(canCreateInvoiceNotice(fieldUser)).toBe(false);
  });

  it("lets the owner read and mark their notice, not another field user", () => {
    expect(canReadNotice(fieldUser, notice)).toBe(true);
    expect(canMarkNoticeRead(fieldUser, notice)).toBe(true);
    expect(canReadNotice(otherField, notice)).toBe(false);
    expect(canMarkNoticeRead(otherField, notice)).toBe(false);
    expect(canReadNotice(admin, notice)).toBe(true);
    expect(canMarkNoticeRead(admin, notice)).toBe(false);
  });

  it("puts the return reason in the email and in-app copy", () => {
    const copy = buildInvoiceNotice(NoticeKind.InvoiceReturned, "09/10/2026 · Leg 1 · A1", "Fix hours");
    expect(copy.title).toBe("Report returned");
    expect(copy.subject).toContain("A1");
    expect(copy.body).toContain("Fix hours");
  });

  it("tells the owner when a report is exported", () => {
    const copy = buildInvoiceNotice(NoticeKind.InvoiceExported, "A1");
    expect(copy.title).toBe("Report exported");
    expect(copy.body).toContain("Exported");
  });

  it("sends one shift-export notice titled with the duty, not each leg", () => {
    const copy = buildInvoiceNotice(
      NoticeKind.InvoiceExported,
      "10/10/2026 – 11/10/2026 · Legs 1–2 · A1",
      null,
      { shift: true },
    );
    expect(copy.title).toBe("Shift invoice exported");
    expect(copy.body).toContain("one shift invoice");
    expect(copy.subject).toContain("A1");
  });
});

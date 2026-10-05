import { describe, expect, it } from "vitest";
import { AccountRole, canEditSensitiveProfile, canViewSensitiveProfile, profileHasBank } from "../src";

const self = { id: "user-1", accountRole: AccountRole.Field };
const other = { id: "user-2", accountRole: AccountRole.Field };
const admin = { id: "admin-1", accountRole: AccountRole.Admin };

describe("profile PII", () => {
  it("lets a user see and edit only their own contact, car, and bank", () => {
    expect(canViewSensitiveProfile(self, "user-1")).toBe(true);
    expect(canEditSensitiveProfile(self, "user-1")).toBe(true);
    expect(canViewSensitiveProfile(other, "user-1")).toBe(false);
    expect(canEditSensitiveProfile(other, "user-1")).toBe(false);
  });

  it("lets admins view every field user's details but not edit them here", () => {
    expect(canViewSensitiveProfile(admin, "user-1")).toBe(true);
    expect(canEditSensitiveProfile(admin, "user-1")).toBe(false);
  });

  it("treats bank as complete only with name, account, and sort code", () => {
    expect(profileHasBank({ bank: null })).toBe(false);
    expect(
      profileHasBank({
        bank: { accountName: "R Nyabakari", accountNumber: "00003502", sortCode: "07-13-06" },
      }),
    ).toBe(true);
  });
});

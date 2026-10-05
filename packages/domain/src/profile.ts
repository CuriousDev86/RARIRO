/**
 * RARIRO OPS — field profile (PII)
 *
 * Field users edit their own contact, personal car, and bank details.
 * Admins can read every field user's record for ops and pay.
 * Other field users must never see this data.
 *
 * Personal car = the user's own vehicle on file.
 * Trip car = lead/rear job vehicle on an assignment (see trip.ts).
 *
 * Bank changes on the profile apply going forward. Exported invoices keep the
 * snapshot used at export time (wire that snapshot in the export slice).
 */

import { AccountRole, Actor, isAdmin } from "./roles";

export type BankDetails = {
  accountName: string;
  accountNumber: string;
  sortCode: string;
};

export type PersonalVehicle = {
  label: string;
  registration: string | null;
};

export type FieldProfile = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  personalVehicle: PersonalVehicle | null;
  bank: BankDetails | null;
};

export function canViewSensitiveProfile(actor: Actor, profileId: string): boolean {
  if (isAdmin(actor.accountRole)) return true;
  return actor.id === profileId;
}

export function canEditSensitiveProfile(actor: Actor, profileId: string): boolean {
  return actor.accountRole === AccountRole.Field && actor.id === profileId;
}

export function profileHasBank(profile: Pick<FieldProfile, "bank">): boolean {
  const b = profile.bank;
  if (!b) return false;
  return Boolean(b.accountName && b.accountNumber && b.sortCode);
}

/**
 * RARIRO OPS — account vs trip roles
 *
 * DEV NOTE (commercial / iOS+Android):
 * Driver and passenger are NOT account types. The same field user can drive
 * on one trip and ride on the next. Admin is the only privileged account type
 * and is never produced by promoting a field login.
 *
 * One codebase ships to iOS, Android, and admin web. Keep role checks in this
 * package so mobile and web cannot drift.
 */

export const APP_NAME = "RARIRO OPS";

/** Who can sign in. Created only by an admin (plus the seeded first admin). */
export const AccountRole = {
  Admin: "admin",
  Field: "field",
} as const;

export type AccountRole = (typeof AccountRole)[keyof typeof AccountRole];

/** Seat on a specific trip car. Stored on the assignment, never on the account. */
export const TripRole = {
  Driver: "driver",
  Passenger: "passenger",
} as const;

export type TripRole = (typeof TripRole)[keyof typeof TripRole];

export type Actor = {
  id: string;
  accountRole: AccountRole;
};

export function isAdmin(role: AccountRole): boolean {
  return role === AccountRole.Admin;
}

export function isFieldAccount(role: AccountRole): boolean {
  return role === AccountRole.Field;
}

/** Field accounts can never be promoted. Admin stays admin. */
export function canChangeAccountRole(from: AccountRole, to: AccountRole): boolean {
  return from === to;
}

export function canCreateAccount(actor: AccountRole, _target: AccountRole): boolean {
  return isAdmin(actor);
}

/** Admin may remove a login. They cannot remove themselves or the last admin. */
export function canDeleteAccount(params: {
  actor: Actor;
  target: { id: string; accountRole: AccountRole };
  adminCount: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!isAdmin(params.actor.accountRole)) {
    return { ok: false, reason: "Only an admin can delete an account." };
  }
  if (params.actor.id === params.target.id) {
    return { ok: false, reason: "You cannot delete your own login." };
  }
  if (params.target.accountRole === AccountRole.Admin && params.adminCount < 2) {
    return { ok: false, reason: "Keep at least one admin." };
  }
  return { ok: true };
}

/** @deprecated Use TripRole. Kept so invoice ownerRole reads clearly in tests and UI. */
export const UserRole = {
  Admin: AccountRole.Admin,
  Driver: TripRole.Driver,
  Passenger: TripRole.Passenger,
} as const;

export type FieldRole = TripRole;

export function isFieldRole(role: string): role is TripRole {
  return role === TripRole.Driver || role === TripRole.Passenger;
}

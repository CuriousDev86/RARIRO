export const APP_NAME = "RARIRO OPS";

export const UserRole = {
  Admin: "admin",
  Driver: "driver",
  Passenger: "passenger",
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const FieldRoles = [UserRole.Driver, UserRole.Passenger] as const;
export type FieldRole = (typeof FieldRoles)[number];

export function isAdmin(role: UserRole): boolean {
  return role === UserRole.Admin;
}

export function isFieldRole(role: UserRole): role is FieldRole {
  return role === UserRole.Driver || role === UserRole.Passenger;
}

/** Field accounts can never be promoted. Admin is created as admin. */
export function canChangeRole(from: UserRole, to: UserRole): boolean {
  if (from === to) return true;
  if (isFieldRole(from) && to === UserRole.Admin) return false;
  if (from === UserRole.Admin && isFieldRole(to)) return false;
  return false;
}

export function canCreateRole(actor: UserRole, _target: UserRole): boolean {
  return isAdmin(actor);
}

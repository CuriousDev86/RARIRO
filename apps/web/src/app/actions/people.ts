"use server";

import { AccountRole, canCreateAccount, canDeleteAccount, canUpdateAccountIdentity } from "@rariro/domain";
import { revalidatePath } from "next/cache";
import { AuthError, requireAdmin } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";

export type PersonRow = {
  id: string;
  account_role: "admin" | "field";
  full_name: string;
  email: string;
  phone: string | null;
  personal_vehicle_label: string | null;
  personal_vehicle_registration: string | null;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_sort_code: string | null;
  hourly_rate: number | null;
};

export async function listPeople(): Promise<{ people: PersonRow[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .select(
        "id, account_role, full_name, email, phone, personal_vehicle_label, personal_vehicle_registration, bank_account_name, bank_account_number, bank_sort_code, hourly_rate",
      )
      .order("full_name");
    if (error) return { people: [], error: error.message };
    return { people: (data ?? []) as PersonRow[], error: null };
  } catch (e) {
    return { people: [], error: e instanceof Error ? e.message : "Failed to load people." };
  }
}

function parseHourlyRate(raw: string | number | null | undefined): { ok: true; rate: number | null } | { ok: false; error: string } {
  if (raw == null || String(raw).trim() === "") return { ok: true, rate: null };
  const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(/^£/, "").trim());
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: "Hourly rate must be a number like 15.50 (or leave it blank)." };
  return { ok: true, rate: Math.round(n * 100) / 100 };
}

export async function createPerson(form: {
  fullName: string;
  email: string;
  password: string;
  accountRole: "admin" | "field";
  hourlyRate?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { user, profile } = await requireAdmin();
    if (!canCreateAccount(AccountRole.Admin, form.accountRole)) {
      return { ok: false, error: "Not allowed to create this account." };
    }
    const fullName = form.fullName.trim();
    const email = form.email.trim().toLowerCase();
    if (!fullName || !email || form.password.length < 8) {
      return { ok: false, error: "Name, email, and a password of at least 8 characters are required." };
    }
    const rate = form.accountRole === "field" ? parseHourlyRate(form.hourlyRate) : ({ ok: true, rate: null } as const);
    if (!rate.ok) return rate;

    const service = createServiceClient();
    const created = await service.auth.admin.createUser({
      email,
      password: form.password,
      email_confirm: true,
      user_metadata: { full_name: fullName, account_role: form.accountRole },
    });
    if (created.error || !created.data.user) {
      return { ok: false, error: created.error?.message ?? "Could not create login." };
    }

    const { error: profileError } = await service.from("profiles").insert({
      id: created.data.user.id,
      account_role: form.accountRole,
      full_name: fullName,
      email,
      password_change_suggested: true,
      hourly_rate: rate.rate,
      created_by: profile.id,
    });

    if (profileError) {
      await service.auth.admin.deleteUser(created.data.user.id);
      return { ok: false, error: profileError.message };
    }

    await service.from("audit_log").insert({
      actor_id: user.id,
      action: "create_person",
      detail: { email, account_role: form.accountRole },
    });

    return { ok: true };
  } catch (e) {
    const message = e instanceof AuthError || e instanceof Error ? e.message : "Could not create person.";
    return { ok: false, error: message };
  }
}

export async function updatePersonIdentity(
  userId: string,
  form: { fullName: string; email: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { user } = await requireAdmin();
    const service = createServiceClient();
    const { data: target, error: targetError } = await service
      .from("profiles")
      .select("id, account_role, full_name, email")
      .eq("id", userId)
      .maybeSingle();
    if (targetError || !target) return { ok: false, error: targetError?.message ?? "Person not found." };

    const check = canUpdateAccountIdentity({
      actor: { id: user.id, accountRole: AccountRole.Admin },
      target: { accountRole: target.account_role as "admin" | "field" },
    });
    if (!check.ok) return { ok: false, error: check.reason };

    const fullName = form.fullName.trim();
    const email = form.email.trim().toLowerCase();
    if (!fullName || !email || !email.includes("@")) {
      return { ok: false, error: "Name and a valid email are required." };
    }

    if (email !== target.email) {
      const { data: taken } = await service.from("profiles").select("id").eq("email", email).neq("id", userId).maybeSingle();
      if (taken) return { ok: false, error: "That email is already in use." };
    }

    const authUpdate = await service.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName, account_role: target.account_role },
    });
    if (authUpdate.error) return { ok: false, error: authUpdate.error.message };

    const { data: saved, error: profileError } = await service
      .from("profiles")
      .update({ full_name: fullName, email })
      .eq("id", userId)
      .select("id, full_name, email")
      .maybeSingle();
    if (profileError || !saved) {
      if (email !== target.email) {
        await service.auth.admin.updateUserById(userId, { email: target.email, email_confirm: true });
      }
      return { ok: false, error: profileError?.message ?? "Could not update this person." };
    }
    if (saved.email !== email || saved.full_name !== fullName) {
      if (email !== target.email) {
        await service.auth.admin.updateUserById(userId, { email: target.email, email_confirm: true });
      }
      return { ok: false, error: "Run SQL 0017 so name and email can be saved." };
    }

    await service.from("invoices").update({ owner_name: fullName }).eq("owner_id", userId);
    await service.from("invoices").update({ counterpart_name: fullName }).eq("counterpart_id", userId);

    await service.from("audit_log").insert({
      actor_id: user.id,
      action: "update_person_identity",
      detail: { user_id: userId, from: { full_name: target.full_name, email: target.email }, to: { full_name: fullName, email } },
    });

    revalidatePath("/people");
    revalidatePath("/trips");
    revalidatePath("/invoices");
    revalidatePath("/exports");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not update this person." };
  }
}

export async function saveHourlyRate(
  userId: string,
  hourlyRate: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
    const service = createServiceClient();
    const { data: target } = await service.from("profiles").select("id, account_role").eq("id", userId).maybeSingle();
    if (!target) return { ok: false, error: "Person not found." };
    if (target.account_role !== "field") return { ok: false, error: "Hourly rate is only for field users." };
    const parsed = parseHourlyRate(hourlyRate);
    if (!parsed.ok) return parsed;
    const rate = parsed.rate;
    const { data: saved, error } = await service
      .from("profiles")
      .update({ hourly_rate: rate })
      .eq("id", userId)
      .select("id, hourly_rate")
      .maybeSingle();
    if (error || !saved) return { ok: false, error: error?.message ?? "Could not save hourly rate." };
    if (Number(saved.hourly_rate) !== Number(rate) && !(saved.hourly_rate == null && rate == null)) {
      return { ok: false, error: "Run SQL 0017 so hourly rate can be saved." };
    }

    await service
      .from("invoices")
      .update({ hourly_rate: rate })
      .eq("owner_id", userId)
      .in("status", ["draft", "returned"]);

    revalidatePath("/people");
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save hourly rate." };
  }
}

export async function deletePerson(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { user } = await requireAdmin();
    const service = createServiceClient();
    const { data: target, error: targetError } = await service
      .from("profiles")
      .select("id, account_role, full_name, email")
      .eq("id", userId)
      .maybeSingle();
    if (targetError || !target) return { ok: false, error: targetError?.message ?? "Person not found." };

    const { count } = await service
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("account_role", AccountRole.Admin);
    const check = canDeleteAccount({
      actor: { id: user.id, accountRole: AccountRole.Admin },
      target: { id: target.id, accountRole: target.account_role as "admin" | "field" },
      adminCount: count ?? 0,
    });
    if (!check.ok) return { ok: false, error: check.reason };

    const { error: counterpartError } = await service
      .from("invoices")
      .update({ counterpart_id: null })
      .eq("counterpart_id", userId)
      .neq("owner_id", userId);
    if (counterpartError) return { ok: false, error: counterpartError.message };

    const { error: exportedByError } = await service.from("invoices").update({ exported_by: null }).eq("exported_by", userId);
    if (exportedByError) return { ok: false, error: exportedByError.message };

    const { error: ownedError } = await service.from("invoices").delete().eq("owner_id", userId);
    if (ownedError) return { ok: false, error: ownedError.message };

    const { error: createdInvError } = await service.from("invoices").update({ created_by: user.id }).eq("created_by", userId);
    if (createdInvError) return { ok: false, error: createdInvError.message };

    const { error: shiftCreatedError } = await service.from("shifts").update({ created_by: user.id }).eq("created_by", userId);
    if (shiftCreatedError) return { ok: false, error: shiftCreatedError.message };

    const { error: asgError } = await service.from("assignments").delete().eq("user_id", userId);
    if (asgError) return { ok: false, error: asgError.message };

    const { error: tripCreatedError } = await service.from("trips").update({ created_by: user.id }).eq("created_by", userId);
    if (tripCreatedError) return { ok: false, error: tripCreatedError.message };

    const { error: profileCreatedError } = await service.from("profiles").update({ created_by: null }).eq("created_by", userId);
    if (profileCreatedError) return { ok: false, error: profileCreatedError.message };

    const { error: auditError } = await service.from("audit_log").update({ actor_id: null }).eq("actor_id", userId);
    if (auditError) return { ok: false, error: auditError.message };

    const { error: profileError } = await service.from("profiles").delete().eq("id", userId);
    if (profileError) return { ok: false, error: profileError.message };

    const removed = await service.auth.admin.deleteUser(userId);
    if (removed.error) return { ok: false, error: removed.error.message };

    await service.from("audit_log").insert({
      actor_id: user.id,
      action: "delete_person",
      detail: { email: target.email, full_name: target.full_name, account_role: target.account_role },
    });

    revalidatePath("/people");
    revalidatePath("/trips");
    revalidatePath("/invoices");
    revalidatePath("/exports");
    return { ok: true };
  } catch (e) {
    const message = e instanceof AuthError || e instanceof Error ? e.message : "Could not delete person.";
    return { ok: false, error: message };
  }
}

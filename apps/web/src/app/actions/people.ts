"use server";

import { AccountRole, canCreateAccount } from "@rariro/domain";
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
};

export async function listPeople(): Promise<{ people: PersonRow[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .select(
        "id, account_role, full_name, email, phone, personal_vehicle_label, personal_vehicle_registration, bank_account_name, bank_account_number, bank_sort_code",
      )
      .order("full_name");
    if (error) return { people: [], error: error.message };
    return { people: (data ?? []) as PersonRow[], error: null };
  } catch (e) {
    return { people: [], error: e instanceof Error ? e.message : "Failed to load people." };
  }
}

export async function createPerson(form: {
  fullName: string;
  email: string;
  password: string;
  accountRole: "admin" | "field";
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

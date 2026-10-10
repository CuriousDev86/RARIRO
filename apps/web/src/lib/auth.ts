import { AccountRole } from "@rariro/domain";
import { createClient } from "@/lib/supabase/server";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("Not signed in.");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, account_role, full_name, email")
    .eq("id", user.id)
    .single();

  if (error || !profile) throw new AuthError("No profile for this login.");
  if (profile.account_role !== AccountRole.Admin) {
    throw new AuthError("This website is for office staff only.");
  }
  return { supabase, user, profile };
}

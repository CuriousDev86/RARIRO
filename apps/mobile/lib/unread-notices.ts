import { supabase } from "./supabase";

export async function countUnreadNotices(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from("notices")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error) return 0;
  return count ?? 0;
}

import {
  AccountRole,
  DEFAULT_TRANSIT_EVENTS,
  TripRole,
  canCreateCustomInvoice,
  defaultInvoiceTitle,
} from "@rariro/domain";
import { supabase } from "./supabase";

function parseJobDate(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: null };
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { ok: true, value: `${iso[1]}-${iso[2]}-${iso[3]}` };
  const uk = value.match(/^(\d{1,2})[/.\\-](\d{1,2})[/.\\-](\d{4})$/);
  if (!uk) return { ok: false, error: "Use the job date as 09/10/2026." };
  const day = Number(uk[1]);
  const month = Number(uk[2]);
  const year = Number(uk[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: "Use the job date as 09/10/2026." };
  }
  return { ok: true, value: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
}

function abortAfter(ms: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

function explain(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (/abort/i.test(msg)) return "That took too long. Check the connection and try again.";
  if (/network|failed to fetch|network request failed/i.test(msg)) {
    return "Could not reach the server. Check the connection and try again.";
  }
  return msg || fallback;
}

export async function createCustomInvoice(params: {
  userId: string;
  jobDate: string;
  leg: number;
  reference: string;
  route: string;
  ownerRole: string;
  counterpartName: string;
}): Promise<{ invoiceId: string } | { error: string }> {
  if (!canCreateCustomInvoice({ id: params.userId, accountRole: AccountRole.Field })) {
    return { error: "Only a field user can create a custom invoice." };
  }
  const reference = params.reference.trim();
  if (!reference) return { error: "Add the trip reference." };
  const parsedDate = parseJobDate(params.jobDate);
  if (!parsedDate.ok) return { error: parsedDate.error };
  const wait = abortAfter(20000);
  try {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", params.userId)
      .abortSignal(wait.signal)
      .single();
    if (profileError || !profile?.full_name) {
      return { error: explain(profileError?.message, "Profile missing.") };
    }
    const role = params.ownerRole === TripRole.Passenger ? TripRole.Passenger : TripRole.Driver;
    const title = defaultInvoiceTitle({
      jobDate: parsedDate.value,
      leg: params.leg || null,
      reference,
      route: params.route.trim() || null,
    });
    const { data: invoice, error } = await supabase
      .from("invoices")
      .insert({
        origin: "staff",
        status: "draft",
        owner_id: params.userId,
        owner_role: role,
        owner_name: profile.full_name,
        counterpart_name: params.counterpartName.trim() || null,
        trip_reference: reference,
        route: params.route.trim() || null,
        job_date: parsedDate.value,
        trip_leg: params.leg || null,
        title,
        no_expenses: false,
        created_by: params.userId,
      })
      .select("id")
      .abortSignal(wait.signal)
      .maybeSingle();
    if (error || !invoice?.id) {
      return { error: explain(error?.message, "Could not create custom invoice.") };
    }
    const { error: evError } = await supabase
      .from("invoice_events")
      .insert(
        DEFAULT_TRANSIT_EVENTS.map((label, sort_order) => ({
          invoice_id: invoice.id,
          sort_order,
          label,
        })),
      )
      .abortSignal(wait.signal);
    if (evError) return { error: explain(evError.message, "Draft created but journey rows failed. Open it from backlog.") };
    return { invoiceId: invoice.id };
  } catch (err) {
    return { error: explain(err, "Could not create custom invoice.") };
  } finally {
    wait.cancel();
  }
}

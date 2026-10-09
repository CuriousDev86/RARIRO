"use server";

/** Admin review queue for staff-origin transit reports (accept or return). */
import { AccountRole, InvoiceOrigin, InvoiceStatus, canAcceptInvoice, canReturnInvoice, compareJobDate } from "@rariro/domain";
import { revalidatePath } from "next/cache";
import { AuthError, requireAdmin } from "@/lib/auth";

export type InvoiceListItem = {
  id: string;
  origin: string;
  status: string;
  owner_name: string;
  owner_role: string;
  counterpart_name: string | null;
  trip_reference: string | null;
  route: string | null;
  job_date: string | null;
  return_reason: string | null;
};

export async function listWorkingInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_name, owner_role, counterpart_name, trip_reference, route, job_date, return_reason")
      .eq("origin", InvoiceOrigin.Staff)
      .in("status", [InvoiceStatus.Draft, InvoiceStatus.InReview, InvoiceStatus.Returned, InvoiceStatus.Accepted])
      .order("job_date", { ascending: true, nullsFirst: false });
    if (error) return { invoices: [], error: error.message };
    return { invoices: [...(data ?? [])].sort((a, b) => compareJobDate(a.job_date, b.job_date)), error: null };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load invoices." };
  }
}

export async function acceptInvoice(invoiceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: invoice } = await supabase.from("invoices").select("id, origin, status").eq("id", invoiceId).single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canAcceptInvoice({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice is not waiting for review." };
    }
    const { error } = await supabase.from("invoices").update({ status: InvoiceStatus.Accepted, return_reason: null }).eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not accept invoice." };
  }
}

export async function returnInvoice(
  invoiceId: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const trimmed = reason.trim();
    if (!trimmed) return { ok: false, error: "A return reason is required." };
    const { data: invoice } = await supabase.from("invoices").select("id, origin, status").eq("id", invoiceId).single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canReturnInvoice({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice is not waiting for review." };
    }
    const { error } = await supabase
      .from("invoices")
      .update({ status: InvoiceStatus.Returned, return_reason: trimmed })
      .eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not return invoice." };
  }
}

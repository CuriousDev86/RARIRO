"use server";

/** Admin review queue for staff-origin transit reports (accept or return). */
import {
  AccountRole,
  InvoiceOrigin,
  InvoiceStatus,
  NoticeKind,
  canAcceptInvoice,
  canReturnInvoice,
  canStandardExport,
  compareHistoryNewestFirst,
  compareJobThenLeg,
  nextStatusAfterExport,
} from "@rariro/domain";
import { revalidatePath } from "next/cache";
import { AuthError, requireAdmin } from "@/lib/auth";
import { notifyInvoiceOwner } from "@/lib/notify-invoice-owner";
import type { SupabaseClient } from "@supabase/supabase-js";

export type InvoiceListItem = {
  id: string;
  origin: string;
  status: string;
  owner_name: string;
  owner_role: string;
  counterpart_name: string | null;
  assignment_id?: string | null;
  trip_reference: string | null;
  route: string | null;
  job_date: string | null;
  trip_leg: number | null;
  title: string | null;
  return_reason: string | null;
  no_expenses: boolean;
  events: { label: string; location: string | null; occurred_at: string | null; odometer: number | null }[];
  expenses: { details: string; location: string | null; occurred_at: string | null; amount: number }[];
  exported_at?: string | null;
};

type InvoiceRow = Omit<InvoiceListItem, "events" | "expenses">;

async function attachBodies(supabase: SupabaseClient, rows: InvoiceRow[]): Promise<InvoiceListItem[]> {
  const ids = rows.map((r) => r.id);
  const [{ data: events }, { data: expenses }] = await Promise.all([
    ids.length
      ? supabase.from("invoice_events").select("invoice_id, label, location, occurred_at, odometer, sort_order").in("invoice_id", ids).order("sort_order")
      : Promise.resolve({ data: [] as { invoice_id: string; label: string; location: string | null; occurred_at: string | null; odometer: number | null }[] }),
    ids.length
      ? supabase.from("expenses").select("invoice_id, details, location, occurred_at, amount").in("invoice_id", ids)
      : Promise.resolve({ data: [] as { invoice_id: string; details: string; location: string | null; occurred_at: string | null; amount: number }[] }),
  ]);
  const eventsBy = new Map<string, InvoiceListItem["events"]>();
  for (const e of events ?? []) {
    const list = eventsBy.get(e.invoice_id) ?? [];
    list.push({
      label: e.label,
      location: e.location,
      occurred_at: e.occurred_at,
      odometer: e.odometer == null ? null : Number(e.odometer),
    });
    eventsBy.set(e.invoice_id, list);
  }
  const expensesBy = new Map<string, InvoiceListItem["expenses"]>();
  for (const e of expenses ?? []) {
    const list = expensesBy.get(e.invoice_id) ?? [];
    list.push({
      details: e.details,
      location: e.location,
      occurred_at: e.occurred_at,
      amount: Number(e.amount) || 0,
    });
    expensesBy.set(e.invoice_id, list);
  }
  return rows.map((row) => ({
    ...row,
    events: eventsBy.get(row.id) ?? [],
    expenses: expensesBy.get(row.id) ?? [],
  }));
}

const invoiceSelect =
  "id, origin, status, owner_id, owner_name, owner_role, counterpart_name, counterpart_id, assignment_id, trip_reference, route, job_date, trip_leg, title, return_reason, no_expenses, exported_at";

export async function listWorkingInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("origin", InvoiceOrigin.Staff)
      .in("status", [InvoiceStatus.Draft, InvoiceStatus.InReview, InvoiceStatus.Returned, InvoiceStatus.Accepted])
      .is("backlog_dismissed_at", null)
      .order("job_date", { ascending: true, nullsFirst: false });
    if (error) return { invoices: [], error: error.message };
    const invoices = await attachBodies(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load invoices." };
  }
}

export async function listAcceptedForExport(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("origin", InvoiceOrigin.Staff)
      .eq("status", InvoiceStatus.Accepted)
      .is("backlog_dismissed_at", null);
    if (error) return { invoices: [], error: error.message };
    const invoices = await attachBodies(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load exports." };
  }
}

export async function listExportedInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("status", InvoiceStatus.Exported);
    if (error) return { invoices: [], error: error.message };
    const invoices = await attachBodies(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) =>
        compareHistoryNewestFirst({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg }),
      ),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load exported invoices." };
  }
}

export async function getInvoiceForExport(invoiceId: string): Promise<{ invoice: InvoiceListItem | null; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase.from("invoices").select(invoiceSelect).eq("id", invoiceId).maybeSingle();
    if (error) return { invoice: null, error: error.message };
    if (!data) return { invoice: null, error: "Invoice not found." };
    const [invoice] = await attachBodies(supabase, [data]);
    if (invoice.counterpart_name) return { invoice, error: null };
    if (!invoice.assignment_id) return { invoice, error: null };
    const { data: asg } = await supabase.from("assignments").select("id, car_id").eq("id", invoice.assignment_id).maybeSingle();
    if (!asg) return { invoice, error: null };
    const { data: other } = await supabase
      .from("assignments")
      .select("user_id")
      .eq("car_id", asg.car_id)
      .neq("id", asg.id)
      .in("status", ["pending_accept", "accepted", "live", "completed"])
      .maybeSingle();
    if (!other?.user_id || other.user_id === (data as { owner_id?: string }).owner_id) return { invoice, error: null };
    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", other.user_id).maybeSingle();
    if (!profile?.full_name) return { invoice, error: null };
    await supabase
      .from("invoices")
      .update({ counterpart_id: other.user_id, counterpart_name: profile.full_name })
      .eq("id", invoice.id);
    return { invoice: { ...invoice, counterpart_name: profile.full_name }, error: null };
  } catch (e) {
    return { invoice: null, error: e instanceof Error ? e.message : "Failed to load invoice." };
  }
}

export async function markInvoiceExported(invoiceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_id, title, trip_reference")
      .eq("id", invoiceId)
      .single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canStandardExport({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "Only an accepted staff invoice can be exported." };
    }
    const next = nextStatusAfterExport(invoice);
    const { error } = await supabase
      .from("invoices")
      .update({
        status: next.status,
        export_kind: next.exportKind,
        exported_at: new Date().toISOString(),
        exported_by: user.id,
      })
      .eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    await notifyInvoiceOwner({
      supabase,
      actorId: user.id,
      ownerId: invoice.owner_id,
      invoiceId,
      invoiceLabel: invoice.title || invoice.trip_reference || "Transit report",
      kind: NoticeKind.InvoiceExported,
    }).catch(() => undefined);
    revalidatePath("/exports");
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not export invoice." };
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
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_id, title, trip_reference")
      .eq("id", invoiceId)
      .single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canReturnInvoice({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice is not waiting for review." };
    }
    const { error } = await supabase
      .from("invoices")
      .update({ status: InvoiceStatus.Returned, return_reason: trimmed })
      .eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    await notifyInvoiceOwner({
      supabase,
      actorId: user.id,
      ownerId: invoice.owner_id,
      invoiceId,
      invoiceLabel: invoice.title || invoice.trip_reference || "Transit report",
      kind: NoticeKind.InvoiceReturned,
      reason: trimmed,
    }).catch(() => undefined);
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not return invoice." };
  }
}

import { defaultInvoiceTitle, transitEventsForLeg } from "@rariro/domain";
import { supabase } from "./supabase";

async function includeHomeBaseForTrip(tripId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("trip_is_last_shift_leg", { p_trip_id: tripId });
  if (error) return true;
  return data === true;
}

async function insertMissingEvents(invoiceId: string, labels: readonly string[]) {
  const { data: existing } = await supabase.from("invoice_events").select("label").eq("invoice_id", invoiceId);
  const have = new Set((existing ?? []).map((e) => e.label));
  const toAdd = labels
    .map((label, sort_order) => ({ invoice_id: invoiceId, sort_order, label }))
    .filter((row) => !have.has(row.label));
  if (toAdd.length === 0) return;
  await supabase.from("invoice_events").insert(toAdd);
}

/** One draft invoice per live assignment. Safe to call more than once. */
export async function ensureDraftInvoice(assignmentId: string, userId: string): Promise<{ invoiceId: string } | { error: string }> {
  const { data: existing } = await supabase
    .from("invoices")
    .select("id")
    .eq("assignment_id", assignmentId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (existing?.id) {
    const { data: asg } = await supabase.from("assignments").select("trip_id").eq("id", assignmentId).maybeSingle();
    const includeHomeBase = asg?.trip_id ? await includeHomeBaseForTrip(asg.trip_id) : true;
    const { data: tripRow } = asg?.trip_id
      ? await supabase.from("trips").select("leg").eq("id", asg.trip_id).maybeSingle()
      : { data: null };
    await insertMissingEvents(
      existing.id,
      transitEventsForLeg(includeHomeBase, { firstMovement: (tripRow?.leg ?? 1) <= 1 }),
    );
    return { invoiceId: existing.id };
  }

  const { data: asg, error: asgError } = await supabase
    .from("assignments")
    .select("id, trip_id, car_id, trip_role, status")
    .eq("id", assignmentId)
    .eq("user_id", userId)
    .single();
  if (asgError || !asg || !["live", "completed", "forfeited"].includes(asg.status)) {
    return { error: asgError?.message ?? "Start the trip before filing an invoice." };
  }

  const [{ data: trip }, { data: car }, { data: profile }, { data: others }] = await Promise.all([
    supabase.from("trips").select("id, reference, leg, route, job_date").eq("id", asg.trip_id).maybeSingle(),
    supabase.from("trip_cars").select("position").eq("id", asg.car_id).single(),
    supabase.from("profiles").select("full_name, hourly_rate").eq("id", userId).single(),
    supabase
      .from("assignments")
      .select("user_id, trip_role")
      .eq("trip_id", asg.trip_id)
      .eq("car_id", asg.car_id)
      .neq("id", assignmentId),
  ]);
  if (!trip || !profile) return { error: "Trip or profile missing." };

  const counterpart = others?.[0];
  let counterpartName: string | null = null;
  if (counterpart?.user_id) {
    const { data: otherProfile } = await supabase.from("profiles").select("full_name").eq("id", counterpart.user_id).single();
    counterpartName = otherProfile?.full_name ?? null;
  }

  const { data: invoice, error: invError } = await supabase
    .from("invoices")
    .insert({
      origin: "staff",
      status: "draft",
      trip_id: trip.id,
      assignment_id: assignmentId,
      owner_id: userId,
      owner_role: asg.trip_role,
      car_position: car?.position ?? null,
      trip_leg: trip.leg,
      owner_name: profile.full_name,
      counterpart_id: counterpart?.user_id ?? null,
      counterpart_name: counterpartName,
      trip_reference: trip.reference,
      route: trip.route,
      job_date: trip.job_date,
      title: defaultInvoiceTitle({
        jobDate: trip.job_date,
        leg: trip.leg,
        reference: trip.reference,
        route: trip.route,
      }),
      no_expenses: false,
      hourly_rate: profile.hourly_rate != null ? Number(profile.hourly_rate) : null,
      created_by: userId,
    })
    .select("id")
    .single();

  if (invError || !invoice) {
    if (invError?.code === "23505") {
      const { data: again } = await supabase.from("invoices").select("id").eq("assignment_id", assignmentId).single();
      if (again?.id) return { invoiceId: again.id };
    }
    return { error: invError?.message ?? "Could not start invoice." };
  }

  const includeHomeBase = await includeHomeBaseForTrip(trip.id);
  const events = transitEventsForLeg(includeHomeBase, { firstMovement: trip.leg <= 1 }).map((label, sort_order) => ({
    invoice_id: invoice.id,
    sort_order,
    label,
  }));
  const { error: evError } = await supabase.from("invoice_events").insert(events);
  if (evError) return { error: evError.message };
  return { invoiceId: invoice.id };
}

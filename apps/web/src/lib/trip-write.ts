/**
 * Trip write helpers. Service role is used only to roll back failed creates
 * and to remove incomplete leftovers that would block a reference + leg.
 */
import { canCloseTripAsHistory } from "@rariro/domain";
import { createServiceClient } from "@/lib/supabase/admin";

export async function hardDeleteTrip(tripId: string) {
  const service = createServiceClient();
  const { data: trip } = await service.from("trips").select("id, shift_id").eq("id", tripId).maybeSingle();
  const { data: asg } = await service.from("assignments").select("id").eq("trip_id", tripId);
  const assignmentIds = (asg ?? []).map((a) => a.id);
  await service.from("invoices").delete().eq("trip_id", tripId);
  if (assignmentIds.length) await service.from("invoices").delete().in("assignment_id", assignmentIds);
  await service.from("assignments").delete().eq("trip_id", tripId);
  await service.from("trip_cars").delete().eq("trip_id", tripId);
  await service.from("trips").delete().eq("id", tripId);
  if (trip?.shift_id) {
    const { count } = await service.from("trips").select("id", { count: "exact", head: true }).eq("shift_id", trip.shift_id);
    if (!count) await service.from("shifts").delete().eq("id", trip.shift_id);
  }
}

export async function purgeIncompleteTripAt(reference: string, leg: number) {
  const service = createServiceClient();
  const { data: rows } = await service.from("trips").select("id").eq("reference", reference).eq("leg", leg);
  for (const row of rows ?? []) {
    const { data: asg } = await service.from("assignments").select("status").eq("trip_id", row.id);
    if (canCloseTripAsHistory(asg ?? []).ok) continue;
    await hardDeleteTrip(row.id);
  }
}

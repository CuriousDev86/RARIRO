/**
 * Trip write helpers. Service role is used only to roll back failed creates
 * and to remove incomplete leftovers that would block a reference + leg.
 */
import { AssignmentStatus, formatJobDate } from "@rariro/domain";
import { createServiceClient } from "@/lib/supabase/admin";

/** Closed trips keep Past jobs as Completed, including leftover Live seats. */
export async function completeSeatsOnClosedTrips(tripIds: string[]) {
  if (tripIds.length === 0) return;
  const service = createServiceClient();
  await service
    .from("assignments")
    .update({ status: AssignmentStatus.Completed })
    .in("trip_id", tripIds)
    .in("status", [AssignmentStatus.Live, AssignmentStatus.Accepted]);
}

/** Throws if any step fails, so callers never report a half-deleted trip as done. */
export async function hardDeleteTrip(tripId: string) {
  const service = createServiceClient();
  const must = (step: string, result: { error: { message: string } | null }) => {
    if (result.error) throw new Error(`Could not delete the trip (${step}): ${result.error.message}`);
  };
  const { data: trip } = await service.from("trips").select("id, shift_id").eq("id", tripId).maybeSingle();
  const { data: asg } = await service.from("assignments").select("id").eq("trip_id", tripId);
  const assignmentIds = (asg ?? []).map((a) => a.id);
  must("reports", await service.from("invoices").delete().eq("trip_id", tripId));
  if (assignmentIds.length) must("reports", await service.from("invoices").delete().in("assignment_id", assignmentIds));
  must("seats", await service.from("assignments").delete().eq("trip_id", tripId));
  must("cars", await service.from("trip_cars").delete().eq("trip_id", tripId));
  must("trip", await service.from("trips").delete().eq("id", tripId));
  if (trip?.shift_id) {
    const { count } = await service.from("trips").select("id", { count: "exact", head: true }).eq("shift_id", trip.shift_id);
    if (!count) await service.from("shifts").delete().eq("id", trip.shift_id);
  }
}

/**
 * Clears an abandoned trip (nobody seated, or everyone released) that would block
 * this reference + leg. A trip with people on it is never removed here — the
 * admin gets told which trip is in the way instead.
 */
export async function purgeIncompleteTripAt(
  reference: string,
  leg: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const service = createServiceClient();
  const { data: rows } = await service.from("trips").select("id, job_date").eq("reference", reference).eq("leg", leg);
  for (const row of rows ?? []) {
    const { data: asg } = await service.from("assignments").select("status").eq("trip_id", row.id);
    const abandoned = (asg ?? []).every((a) => a.status === AssignmentStatus.Released);
    if (abandoned) {
      await hardDeleteTrip(row.id);
      continue;
    }
    return {
      ok: false,
      error: `${reference} Leg ${leg} already exists${row.job_date ? ` (${formatJobDate(row.job_date)})` : ""}. Use a different reference, or delete that trip first.`,
    };
  }
  return { ok: true };
}

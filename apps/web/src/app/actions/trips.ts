"use server";

/**
 * Admin trip writes. Create is validate → insert trip/cars/assignments, and
 * hard-delete on any failure so a half-saved row cannot block (reference, leg).
 */
import {
  AccountRole,
  AssignmentStatus,
  CarPosition,
  TripStatus,
  compareJobThenLeg,
  canAssignUserToTrip,
  canAdminDeleteTrip,
  canCloseShiftAsHistory,
  canCloseTripAsHistory,
  canDiscardIncompleteTrip,
  canRetractAssignment,
  canAddShiftLeg,
  defaultCarPosition,
  nextShiftLeg,
  type Assignment,
  type Trip,
} from "@rariro/domain";
import { AuthError, requireAdmin } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { completeSeatsOnClosedTrips, hardDeleteTrip, purgeIncompleteTripAt } from "@/lib/trip-write";

export type TripListItem = {
  id: string;
  shift_id: string | null;
  reference: string;
  leg: number;
  job_date: string | null;
  route: string | null;
  status: "draft" | "open" | "closed";
  cars: { id: string; position: "lead" | "rear"; vehicle_label: string | null }[];
  assignments: {
    id: string;
    car_id: string;
    user_id: string;
    trip_role: "driver" | "passenger";
    status: "pending_accept" | "accepted" | "live" | "completed" | "forfeited" | "released";
    full_name: string;
  }[];
};

export async function listTrips(): Promise<{ trips: TripListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data: trips, error } = await supabase
      .from("trips")
      .select("id, shift_id, reference, leg, job_date, route, status")
      .order("job_date", { ascending: true, nullsFirst: false });
    if (error) return { trips: [], error: error.message };
    const ids = (trips ?? []).map((t) => t.id);
    if (ids.length === 0) return { trips: [], error: null };

    const { data: cars } = await supabase.from("trip_cars").select("id, trip_id, position, vehicle_label").in("trip_id", ids);
    const closedIds = (trips ?? []).filter((t) => t.status === TripStatus.Closed).map((t) => t.id);
    await completeSeatsOnClosedTrips(closedIds);
    const { data: asg } = await supabase
      .from("assignments")
      .select("id, trip_id, car_id, user_id, trip_role, status")
      .in("trip_id", ids);
    const userIds = [...new Set((asg ?? []).map((a) => a.user_id))];
    const { data: names } = userIds.length
      ? await supabase.from("profiles").select("id, full_name").in("id", userIds)
      : { data: [] as { id: string; full_name: string }[] };
    const nameById = Object.fromEntries((names ?? []).map((n) => [n.id, n.full_name]));

    return {
      trips: (trips ?? [])
        .map((t) => ({
          id: t.id,
          shift_id: t.shift_id ?? null,
          reference: t.reference,
          leg: t.leg,
          job_date: t.job_date,
          route: t.route,
          status: t.status,
          cars: (cars ?? [])
            .filter((c) => c.trip_id === t.id)
            .map((c) => ({ id: c.id, position: c.position, vehicle_label: c.vehicle_label })),
          assignments: (asg ?? [])
            .filter((a) => a.trip_id === t.id)
            .map((a) => ({
              id: a.id,
              car_id: a.car_id,
              user_id: a.user_id,
              trip_role: a.trip_role,
              status: a.status,
              full_name: nameById[a.user_id] ?? "Unknown",
            })),
        }))
        // Closed trips only stay visible if someone was actually assigned.
        // Unused / mistyped trips are listed only while still open so they can be deleted.
        .filter((t) => t.status !== "closed" || t.assignments.length > 0)
        .sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.leg }, { jobDate: b.job_date, leg: b.leg })),
      error: null,
    };
  } catch (e) {
    return { trips: [], error: e instanceof Error ? e.message : "Failed to load trips." };
  }
}

type TripCrewForm = {
  reference: string;
  jobDate: string;
  route: string;
  carCount: 1 | 2;
  rearDriverId: string;
  rearPassengerId: string;
  leadDriverId?: string;
  leadPassengerId?: string;
};

export async function createTrip(form: TripCrewForm): Promise<{ ok: true } | { ok: false; error: string }> {
  let createdTripId: string | undefined;
  let createdShiftId: string | undefined;
  try {
    const { supabase, user } = await requireAdmin();
    const reference = form.reference.trim();
    if (!reference) return { ok: false, error: "Trip reference is required." };
    const leg = 1;
    await purgeIncompleteTripAt(reference, leg);

    const { data: shift, error: shiftError } = await supabase.from("shifts").insert({ created_by: user.id }).select("id").single();
    if (shiftError || !shift) {
      return {
        ok: false,
        error: shiftError?.message?.includes("schema cache") || shiftError?.message?.includes("shifts")
          ? "Run SQL 0019 so trips can be chained as a shift (Leg 1, 2, 3…)."
          : (shiftError?.message ?? "Could not start a shift."),
      };
    }
    createdShiftId = shift.id;

    const crewIds = [form.rearDriverId, form.rearPassengerId];
    if (form.carCount === 2) {
      if (!form.leadDriverId || !form.leadPassengerId) {
        return { ok: false, error: "Pick a driver and a passenger for the lead car." };
      }
      crewIds.push(form.leadDriverId, form.leadPassengerId);
    }
    if (crewIds.some((id) => !id)) {
      return { ok: false, error: "Pick a driver and a passenger for each car." };
    }
    if (new Set(crewIds).size !== crewIds.length) {
      return { ok: false, error: "Each person can only sit in one seat on this trip." };
    }

    const { data: people } = await supabase
      .from("profiles")
      .select("id, account_role, full_name, personal_vehicle_label, personal_vehicle_registration")
      .in("id", crewIds);
    if ((people ?? []).length !== crewIds.length) {
      return { ok: false, error: "One of the selected people was not found." };
    }
    if ((people ?? []).some((p) => p.account_role !== AccountRole.Field)) {
      return { ok: false, error: "Only field users can be put on a trip." };
    }

    const byId = Object.fromEntries((people ?? []).map((p) => [p.id, p]));
    const caption = (userId: string) => {
      const p = byId[userId];
      if (!p) return "Car";
      const vehicle = [p.personal_vehicle_label, p.personal_vehicle_registration].filter(Boolean).join(" · ");
      return vehicle ? `${p.full_name} — ${vehicle}` : p.full_name;
    };

    let { data: trip, error } = await supabase
      .from("trips")
      .insert({
        shift_id: shift.id,
        reference,
        leg,
        job_date: form.jobDate || null,
        route: form.route.trim() || null,
        status: TripStatus.Open,
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error && (error.message.includes("trips_reference_leg_key") || error.message.includes("trips_reference_key"))) {
      await purgeIncompleteTripAt(reference, leg);
      const retry = await supabase
        .from("trips")
        .insert({
          shift_id: shift.id,
          reference,
          leg,
          job_date: form.jobDate || null,
          route: form.route.trim() || null,
          status: TripStatus.Open,
          created_by: user.id,
        })
        .select("id")
        .single();
      trip = retry.data;
      error = retry.error;
    }
    if (error || !trip) {
      if (error?.message?.includes("trips_reference_key")) {
        return {
          ok: false,
          error:
            "The database still blocks the same reference on a later leg. In Supabase SQL Editor run the contents of supabase/migrations/0002_trip_reference_per_leg.sql once, then try again.",
        };
      }
      if (error?.message?.includes("trips_reference_leg_key")) {
        return {
          ok: false,
          error: "That reference is already used on this leg by a completed trip. Use the next leg number.",
        };
      }
      return { ok: false, error: error?.message ?? "Could not create trip." };
    }
    createdTripId = trip.id;

    const abort = async (message: string) => {
      await hardDeleteTrip(trip.id);
      return { ok: false as const, error: message };
    };

    const rows = defaultCarPosition(form.carCount).map((position) => ({
      trip_id: trip.id,
      position,
      vehicle_label:
        position === CarPosition.Lead ? caption(form.leadDriverId!) : caption(form.rearDriverId),
    }));
    const { data: cars, error: carError } = await supabase.from("trip_cars").insert(rows).select("id, position");
    if (carError || !cars) return abort(carError?.message ?? "Could not save cars.");

    const rear = cars.find((c) => c.position === CarPosition.Rear);
    const lead = cars.find((c) => c.position === CarPosition.Lead);
    const seats: { carId: string; userId: string; tripRole: "driver" | "passenger" }[] = [];
    if (rear) {
      seats.push(
        { carId: rear.id, userId: form.rearDriverId, tripRole: "driver" },
        { carId: rear.id, userId: form.rearPassengerId, tripRole: "passenger" },
      );
    }
    if (lead && form.leadDriverId && form.leadPassengerId) {
      seats.push(
        { carId: lead.id, userId: form.leadDriverId, tripRole: "driver" },
        { carId: lead.id, userId: form.leadPassengerId, tripRole: "passenger" },
      );
    }
    if (seats.length !== crewIds.length) {
      return abort("Could not build the full crew. The trip was not saved.");
    }
    const { error: seatError } = await supabase.from("assignments").insert(
      seats.map((seat) => ({
        trip_id: trip.id,
        car_id: seat.carId,
        user_id: seat.userId,
        trip_role: seat.tripRole,
        status: AssignmentStatus.PendingAccept,
      })),
    );
    if (seatError) return abort(seatError.message);
    return { ok: true };
  } catch (e) {
    if (createdTripId) {
      try {
        await hardDeleteTrip(createdTripId);
      } catch {
        /* best-effort rollback */
      }
    } else if (createdShiftId) {
      try {
        await createServiceClient().from("shifts").delete().eq("id", createdShiftId);
      } catch {
        /* best-effort rollback */
      }
    }
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not create trip." };
  }
}

export async function createNextLeg(
  shiftId: string,
  form: TripCrewForm,
): Promise<{ ok: true } | { ok: false; error: string }> {
  let createdTripId: string | undefined;
  try {
    const { supabase, user } = await requireAdmin();
    if (!canAddShiftLeg({ id: user.id, accountRole: AccountRole.Admin })) {
      return { ok: false, error: "Only an admin can add the next leg." };
    }
    const reference = form.reference.trim();
    if (!reference) return { ok: false, error: "Trip reference is required." };
    const { data: existing, error: shiftError } = await supabase.from("trips").select("id, leg").eq("shift_id", shiftId);
    if (shiftError || !existing?.length) {
      return { ok: false, error: shiftError?.message ?? "Shift not found. Run SQL 0019 if this is a new install." };
    }
    const leg = nextShiftLeg(existing);
    await purgeIncompleteTripAt(reference, leg);

    const crewIds = [form.rearDriverId, form.rearPassengerId];
    if (form.carCount === 2) {
      if (!form.leadDriverId || !form.leadPassengerId) {
        return { ok: false, error: "Pick a driver and a passenger for the lead car." };
      }
      crewIds.push(form.leadDriverId, form.leadPassengerId);
    }
    if (crewIds.some((id) => !id)) {
      return { ok: false, error: "Pick a driver and a passenger for each car." };
    }
    if (new Set(crewIds).size !== crewIds.length) {
      return { ok: false, error: "Each person can only sit in one seat on this trip." };
    }

    const { data: people } = await supabase
      .from("profiles")
      .select("id, account_role, full_name, personal_vehicle_label, personal_vehicle_registration")
      .in("id", crewIds);
    if ((people ?? []).length !== crewIds.length) {
      return { ok: false, error: "One of the selected people was not found." };
    }
    if ((people ?? []).some((p) => p.account_role !== AccountRole.Field)) {
      return { ok: false, error: "Only field users can be put on a trip." };
    }
    const byId = Object.fromEntries((people ?? []).map((p) => [p.id, p]));
    const caption = (userId: string) => {
      const p = byId[userId];
      if (!p) return "Car";
      const vehicle = [p.personal_vehicle_label, p.personal_vehicle_registration].filter(Boolean).join(" · ");
      return vehicle ? `${p.full_name} — ${vehicle}` : p.full_name;
    };

    const { data: trip, error } = await supabase
      .from("trips")
      .insert({
        shift_id: shiftId,
        reference,
        leg,
        job_date: form.jobDate || null,
        route: form.route.trim() || null,
        status: TripStatus.Open,
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !trip) {
      if (error?.message?.includes("trips_reference_leg_key")) {
        return { ok: false, error: "That reference is already used on this leg. Pick another reference." };
      }
      return { ok: false, error: error?.message ?? "Could not add this leg." };
    }
    createdTripId = trip.id;
    const abort = async (message: string) => {
      await hardDeleteTrip(trip.id);
      return { ok: false as const, error: message };
    };

    const rows = defaultCarPosition(form.carCount).map((position) => ({
      trip_id: trip.id,
      position,
      vehicle_label: position === CarPosition.Lead ? caption(form.leadDriverId!) : caption(form.rearDriverId),
    }));
    const { data: cars, error: carError } = await supabase.from("trip_cars").insert(rows).select("id, position");
    if (carError || !cars) return abort(carError?.message ?? "Could not save cars.");

    const rear = cars.find((c) => c.position === CarPosition.Rear);
    const lead = cars.find((c) => c.position === CarPosition.Lead);
    const seats: { carId: string; userId: string; tripRole: "driver" | "passenger" }[] = [];
    if (rear) {
      seats.push(
        { carId: rear.id, userId: form.rearDriverId, tripRole: "driver" },
        { carId: rear.id, userId: form.rearPassengerId, tripRole: "passenger" },
      );
    }
    if (lead && form.leadDriverId && form.leadPassengerId) {
      seats.push(
        { carId: lead.id, userId: form.leadDriverId, tripRole: "driver" },
        { carId: lead.id, userId: form.leadPassengerId, tripRole: "passenger" },
      );
    }
    if (seats.length !== crewIds.length) return abort("Could not build the full crew. The leg was not saved.");
    const { error: seatError } = await supabase.from("assignments").insert(
      seats.map((seat) => ({
        trip_id: trip.id,
        car_id: seat.carId,
        user_id: seat.userId,
        trip_role: seat.tripRole,
        status: AssignmentStatus.PendingAccept,
      })),
    );
    if (seatError) return abort(seatError.message);
    return { ok: true };
  } catch (e) {
    if (createdTripId) {
      try {
        await hardDeleteTrip(createdTripId);
      } catch {
        /* best-effort rollback */
      }
    }
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not add this leg." };
  }
}

export async function assignSeat(form: {
  tripId: string;
  carId: string;
  userId: string;
  tripRole: "driver" | "passenger";
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();

    const { data: tripRow, error: tripError } = await supabase
      .from("trips")
      .select("id, reference, leg, job_date, route, status")
      .eq("id", form.tripId)
      .single();
    if (tripError || !tripRow) return { ok: false, error: "Trip not found." };

    const { data: cars } = await supabase.from("trip_cars").select("id, position, vehicle_label").eq("trip_id", form.tripId);
    const { data: existingRows } = await supabase
      .from("assignments")
      .select("id, trip_id, car_id, user_id, trip_role, status")
      .eq("trip_id", form.tripId);

    const { data: person } = await supabase.from("profiles").select("id, account_role").eq("id", form.userId).single();
    if (!person) return { ok: false, error: "Person not found." };

    const trip: Trip = {
      id: tripRow.id,
      reference: tripRow.reference,
      leg: tripRow.leg,
      jobDate: tripRow.job_date,
      route: tripRow.route,
      status: tripRow.status,
      cars: (cars ?? []).map((c) => ({
        id: c.id,
        position: c.position,
        vehicleLabel: c.vehicle_label,
      })),
    };

    const existing: Assignment[] = (existingRows ?? []).map((a) => ({
      id: a.id,
      tripId: a.trip_id,
      carId: a.car_id,
      userId: a.user_id,
      tripRole: a.trip_role,
      status: a.status,
    }));

    const check = canAssignUserToTrip({
      actor: { id: user.id, accountRole: AccountRole.Admin },
      userId: form.userId,
      userAccountRole: person.account_role,
      trip,
      seat: { carId: form.carId, tripRole: form.tripRole },
      existing,
    });
    if (!check.ok) return { ok: false, error: check.reason };

    const { error } = await supabase.from("assignments").insert({
      trip_id: form.tripId,
      car_id: form.carId,
      user_id: form.userId,
      trip_role: form.tripRole,
      status: AssignmentStatus.PendingAccept,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not assign." };
  }
}

export async function closeTrip(tripId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();
    const { data: rows } = await supabase.from("assignments").select("status").eq("trip_id", tripId);
    const check = canCloseTripAsHistory(rows ?? []);
    if (!check.ok) return { ok: false, error: check.reason };
    const service = createServiceClient();
    const { error: completeError } = await service
      .from("assignments")
      .update({ status: AssignmentStatus.Completed })
      .eq("trip_id", tripId)
      .in("status", [AssignmentStatus.Live, AssignmentStatus.Accepted]);
    if (completeError) return { ok: false, error: completeError.message };
    const { error } = await supabase.from("trips").update({ status: TripStatus.Closed }).eq("id", tripId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not close trip." };
  }
}

export async function closeShift(shiftId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();
    const { data: trips, error: tripError } = await supabase
      .from("trips")
      .select("id, status")
      .eq("shift_id", shiftId);
    if (tripError) return { ok: false, error: tripError.message };
    const ids = (trips ?? []).map((t) => t.id);
    const { data: seats } = ids.length
      ? await supabase.from("assignments").select("trip_id, status").in("trip_id", ids)
      : { data: [] as { trip_id: string; status: string }[] };
    const check = canCloseShiftAsHistory(
      (trips ?? []).map((t) => ({
        status: t.status as (typeof TripStatus)[keyof typeof TripStatus],
        assignments: (seats ?? [])
          .filter((a) => a.trip_id === t.id)
          .map((a) => ({ status: a.status as (typeof AssignmentStatus)[keyof typeof AssignmentStatus] })),
      })),
    );
    if (!check.ok) return { ok: false, error: check.reason };
    const openIds = (trips ?? []).filter((t) => t.status !== TripStatus.Closed).map((t) => t.id);
    if (openIds.length === 0) return { ok: false, error: "This shift is already closed." };
    const service = createServiceClient();
    const { error: completeError } = await service
      .from("assignments")
      .update({ status: AssignmentStatus.Completed })
      .in("trip_id", openIds)
      .in("status", [AssignmentStatus.Live, AssignmentStatus.Accepted]);
    if (completeError) return { ok: false, error: completeError.message };
    const { error } = await supabase.from("trips").update({ status: TripStatus.Closed }).in("id", openIds);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not close shift." };
  }
}

/** Remove a trip that never became complete history (unused or not fully accepted). */
export async function discardIncompleteTrip(tripId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();
    const { data: rows } = await supabase.from("assignments").select("status").eq("trip_id", tripId);
    const check = canDiscardIncompleteTrip(rows ?? []);
    if (!check.ok) return { ok: false, error: check.reason };
    await hardDeleteTrip(tripId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not discard trip." };
  }
}

/** Remove a trip from every account. Live seats are deleted too — they do not become Past jobs. */
export async function deleteTrip(tripId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();
    const { data: rows } = await supabase.from("assignments").select("status").eq("trip_id", tripId);
    const check = canAdminDeleteTrip(rows ?? []);
    if (!check.ok) return { ok: false, error: check.reason };
    await hardDeleteTrip(tripId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not delete trip." };
  }
}

/** Remove a seat that is not live. Live trips must be forfeited by the field user. */
export async function retractAssignment(assignmentId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: row } = await supabase
      .from("assignments")
      .select("id, trip_id, car_id, user_id, trip_role, status")
      .eq("id", assignmentId)
      .single();
    if (!row) return { ok: false, error: "Assignment not found." };
    const assignment: Assignment = {
      id: row.id,
      tripId: row.trip_id,
      carId: row.car_id,
      userId: row.user_id,
      tripRole: row.trip_role,
      status: row.status,
    };
    const check = canRetractAssignment({ id: user.id, accountRole: AccountRole.Admin }, assignment);
    if (!check.ok) return { ok: false, error: check.reason };
    await supabase.from("invoices").delete().eq("assignment_id", assignmentId);
    const { error } = await supabase.from("assignments").delete().eq("id", assignmentId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not retract assignment." };
  }
}

/** Remove a mistyped / unused trip. Refused if anyone was assigned. */
export async function deleteUnusedTrip(tripId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();
    const { count } = await supabase
      .from("assignments")
      .select("id", { count: "exact", head: true })
      .eq("trip_id", tripId);
    if (count && count > 0) {
      return { ok: false, error: "This trip has assignments. Close it instead of deleting." };
    }
    await hardDeleteTrip(tripId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not delete trip." };
  }
}

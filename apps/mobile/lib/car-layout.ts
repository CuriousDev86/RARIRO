import { CarPosition, carTransitLayout, type CarTransitLayout } from "@rariro/domain";
import { supabase } from "./supabase";

export type ShiftCarContext = CarTransitLayout & {
  leg: number;
  lastLeg: number;
  nextReference: string | null;
  nextRoute: string | null;
};

type LayoutRpc = {
  first_movement?: boolean;
  include_home_base?: boolean;
  leg?: number;
  last_leg?: number;
  next_reference?: string | null;
  next_route?: string | null;
};

export async function loadShiftCarContext(tripId: string, carId: string, userId: string): Promise<ShiftCarContext> {
  const fallback: ShiftCarContext = {
    firstMovement: true,
    includeHomeBase: true,
    leg: 1,
    lastLeg: 1,
    nextReference: null,
    nextRoute: null,
  };
  const { data: rpc } = await supabase.rpc("car_transit_layout", {
    p_trip_id: tripId,
    p_car_id: carId,
    p_user_id: userId,
  });
  const parsed = (typeof rpc === "string" ? JSON.parse(rpc) : rpc) as LayoutRpc | null;
  if (parsed && typeof parsed.include_home_base === "boolean") {
    const { data: trip } = await supabase.from("trips").select("leg").eq("id", tripId).maybeSingle();
    return {
      firstMovement: parsed.first_movement !== false,
      includeHomeBase: parsed.include_home_base !== false,
      leg: parsed.leg ?? trip?.leg ?? 1,
      lastLeg: parsed.last_leg ?? parsed.leg ?? trip?.leg ?? 1,
      nextReference: parsed.next_reference ?? null,
      nextRoute: parsed.next_route ?? null,
    };
  }
  const { data: trip } = await supabase.from("trips").select("id, shift_id, leg").eq("id", tripId).maybeSingle();
  const { data: thisCar } = await supabase.from("trip_cars").select("position").eq("id", carId).maybeSingle();
  if (!trip) return fallback;
  const position = (thisCar?.position as CarPosition | undefined) ?? CarPosition.Rear;
  const { data: siblings } = trip.shift_id
    ? await supabase.from("trips").select("id, shift_id, leg, reference, route").eq("shift_id", trip.shift_id)
    : { data: [{ id: trip.id, shift_id: trip.shift_id, leg: trip.leg, reference: null, route: null }] };
  const rows = siblings?.length ? siblings : [{ id: trip.id, shift_id: trip.shift_id, leg: trip.leg, reference: null, route: null }];
  const lastLeg = Math.max(...rows.map((t) => t.leg));
  const next = rows.find((t) => t.leg === trip.leg + 1);
  const ids = rows.map((t) => t.id);
  const [{ data: cars }, { data: asgs }] = await Promise.all([
    supabase.from("trip_cars").select("id, trip_id, position").in("trip_id", ids),
    supabase.from("assignments").select("trip_id, car_id, user_id, status").in("trip_id", ids),
  ]);
  const computed = carTransitLayout({
    tripId,
    userId,
    carPosition: position,
    shiftTrips: rows.map((t) => ({ id: t.id, shiftId: t.shift_id, leg: t.leg })),
    tripCars: (cars ?? []).map((c) => ({ tripId: c.trip_id, carId: c.id, position: c.position as CarPosition })),
    assignments: (asgs ?? []).map((a) => ({
      tripId: a.trip_id,
      carId: a.car_id,
      userId: a.user_id,
      status: a.status,
    })),
  });
  return {
    ...computed,
    leg: trip.leg,
    lastLeg,
    nextReference: next?.reference ?? null,
    nextRoute: next?.route ?? null,
  };
}

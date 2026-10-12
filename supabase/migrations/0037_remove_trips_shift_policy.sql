-- assigned_to_shift() reads trips, and trips RLS called it, so every trips
-- select (admin report and mobile) hit "infinite recursion detected in policy
-- for relation trips". Layout already uses car_transit_layout (definer).

drop policy if exists assignments_same_shift_read on public.assignments;

drop policy if exists trips_assigned_read on public.trips;
create policy trips_assigned_read on public.trips
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trips.id and a.user_id = auth.uid()
    )
  );

drop policy if exists trip_cars_assigned_read on public.trip_cars;
create policy trip_cars_assigned_read on public.trip_cars
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trip_cars.trip_id and a.user_id = auth.uid()
    )
  );

drop function if exists public.assigned_to_shift(uuid);

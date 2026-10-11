-- Field app needs to know if a later leg exists so home-base events are last-leg only.

create or replace function public.trip_is_last_shift_leg(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.trips this_trip
    join public.trips later
      on later.shift_id = this_trip.shift_id
     and later.leg > this_trip.leg
    where this_trip.id = p_trip_id
  );
$$;

grant execute on function public.trip_is_last_shift_leg(uuid) to authenticated;

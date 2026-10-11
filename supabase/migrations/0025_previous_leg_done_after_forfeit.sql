-- Earlier legs are done when nobody is still pending, accepted, or live.
-- An all-forfeited (or retracted) previous leg must not block Start on the next.

create or replace function public.shift_previous_legs_done(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.trips this_trip
    join public.trips earlier
      on earlier.shift_id = this_trip.shift_id
     and earlier.leg < this_trip.leg
    where this_trip.id = p_trip_id
      and exists (
        select 1 from public.assignments a
        where a.trip_id = earlier.id
          and a.status in ('pending_accept', 'accepted', 'live')
      )
  );
$$;

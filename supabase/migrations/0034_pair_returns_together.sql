-- The pair in a car moves together. Finish task only when the same committed
-- pair is on the next sequential leg. If either partner is missing, both reports go home.

create or replace function public.committed_crew_on_car_position(p_trip_id uuid, p_position public.car_position)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(u order by u), '{}'::uuid[])
  from (
    select distinct a.user_id as u
    from public.assignments a
    join public.trip_cars c on c.id = a.car_id
    where a.trip_id = p_trip_id
      and c.position = p_position
      and a.status in ('accepted', 'live', 'completed')
  ) s;
$$;

create or replace function public.car_transit_layout(p_trip_id uuid, p_car_id uuid, p_user_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_shift uuid;
  v_leg int;
  v_pos public.car_position;
  v_here uuid[];
  v_prev uuid[];
  v_next uuid[];
  v_prev_trip uuid;
  v_next_trip uuid;
begin
  select t.shift_id, t.leg, c.position
    into v_shift, v_leg, v_pos
    from public.trips t
    join public.trip_cars c on c.id = p_car_id and c.trip_id = t.id
   where t.id = p_trip_id;
  if v_pos is null then
    return json_build_object('first_movement', true, 'include_home_base', true);
  end if;
  v_here := public.occupying_crew_on_car_position(p_trip_id, v_pos);
  if v_shift is null then
    return json_build_object('first_movement', true, 'include_home_base', true);
  end if;
  select t.id into v_prev_trip
    from public.trips t
   where t.shift_id = v_shift and t.leg < v_leg
   order by t.leg desc
   limit 1;
  select t.id into v_next_trip
    from public.trips t
   where t.shift_id = v_shift and t.leg > v_leg
   order by t.leg asc
   limit 1;
  v_prev := case when v_prev_trip is null then '{}'::uuid[] else public.committed_crew_on_car_position(v_prev_trip, v_pos) end;
  v_next := case when v_next_trip is null then '{}'::uuid[] else public.committed_crew_on_car_position(v_next_trip, v_pos) end;
  return json_build_object(
    'first_movement', not public.same_occupying_crew(v_here, v_prev),
    'include_home_base', not public.same_occupying_crew(v_here, v_next)
  );
end;
$$;

grant execute on function public.committed_crew_on_car_position(uuid, public.car_position) to authenticated;
grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

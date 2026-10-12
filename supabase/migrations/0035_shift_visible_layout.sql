-- Stay-out uses the full shift inside car_transit_layout (security definer).
-- Do not put assigned_to_shift() on trips RLS — that recurses.

create or replace function public.on_same_open_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.assignments
    where trip_id = p_trip_id
      and user_id = auth.uid()
      and status in ('pending_accept', 'accepted', 'live', 'completed')
  );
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
  v_prev_leg int;
  v_next_leg int;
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
  select t.id, t.leg into v_prev_trip, v_prev_leg
    from public.trips t
   where t.shift_id = v_shift and t.leg < v_leg
   order by t.leg desc
   limit 1;
  select t.id, t.leg into v_next_trip, v_next_leg
    from public.trips t
   where t.shift_id = v_shift and t.leg > v_leg
   order by t.leg asc
   limit 1;
  v_prev := case
    when v_prev_trip is not null and v_prev_leg = v_leg - 1 then public.committed_crew_on_car_position(v_prev_trip, v_pos)
    else '{}'::uuid[]
  end;
  v_next := case
    when v_next_trip is not null and v_next_leg = v_leg + 1 then public.committed_crew_on_car_position(v_next_trip, v_pos)
    else '{}'::uuid[]
  end;
  return json_build_object(
    'first_movement', v_prev_leg is distinct from v_leg - 1 or not public.same_occupying_crew(v_here, v_prev),
    'include_home_base', v_next_leg is distinct from v_leg + 1 or not public.same_occupying_crew(v_here, v_next),
    'leg', v_leg,
    'last_leg', (select max(t.leg) from public.trips t where t.shift_id = v_shift),
    'next_reference', case when v_next_leg = v_leg + 1 then (select t.reference from public.trips t where t.id = v_next_trip) end,
    'next_route', case when v_next_leg = v_leg + 1 then (select t.route from public.trips t where t.id = v_next_trip) end
  );
end;
$$;

grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

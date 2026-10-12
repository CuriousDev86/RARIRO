-- Same pair on the next sequential leg stays out even if they swap lead/rear.
-- Run this in the Supabase SQL editor so field phones pick it up (the app
-- reads car_transit_layout from the database, not from laptop-only code).

create or replace function public.car_transit_layout_for_car(p_trip_id uuid, p_car_id uuid)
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
  v_prev_trip uuid;
  v_next_trip uuid;
  v_prev_leg int;
  v_next_leg int;
  v_from_prev boolean;
  v_onto_next boolean;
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
  v_from_prev := v_prev_trip is not null and v_prev_leg = v_leg - 1 and (
    public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_prev_trip, 'lead'))
    or public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_prev_trip, 'rear'))
  );
  v_onto_next := v_next_trip is not null and v_next_leg = v_leg + 1 and (
    public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_next_trip, 'lead'))
    or public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_next_trip, 'rear'))
  );
  return json_build_object(
    'first_movement', not v_from_prev,
    'include_home_base', not v_onto_next,
    'leg', v_leg,
    'last_leg', (select max(t.leg) from public.trips t where t.shift_id = v_shift),
    'next_reference', case when v_next_leg = v_leg + 1 then (select t.reference from public.trips t where t.id = v_next_trip) end,
    'next_route', case when v_next_leg = v_leg + 1 then (select t.route from public.trips t where t.id = v_next_trip) end
  );
end;
$$;

create or replace function public.car_transit_layout(p_trip_id uuid, p_car_id uuid, p_user_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not allowed';
  end if;
  if not public.is_admin() and not exists (
    select 1 from public.assignments a
    where a.trip_id = p_trip_id and a.user_id = auth.uid()
  ) then
    raise exception 'not allowed';
  end if;
  return public.car_transit_layout_for_car(p_trip_id, p_car_id);
end;
$$;

revoke all on function public.car_transit_layout_for_car(uuid, uuid) from public, anon, authenticated;
revoke all on function public.car_transit_layout(uuid, uuid, uuid) from public, anon;
grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

-- Existing drafts still have “heading back to base”. Rewrite stay-out legs to Finish task.
update public.invoice_events e
set label = 'UK team finish task'
where e.label = 'UK team heading back to base'
  and exists (
    select 1
    from public.invoices i
    join public.assignments a on a.id = i.assignment_id
    where i.id = e.invoice_id
      and i.origin = 'staff'
      and i.status in ('draft', 'returned')
      and a.trip_id is not null
      and a.car_id is not null
      and coalesce((public.car_transit_layout_for_car(a.trip_id, a.car_id)->>'include_home_base')::boolean, true) = false
  );

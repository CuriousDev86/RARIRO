-- Transit report layout is per car crew: same pair overnight vs return to base vs joiner on the way.

create or replace function public.occupying_crew_on_car_position(p_trip_id uuid, p_position public.car_position)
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
      and a.status in ('pending_accept', 'accepted', 'live', 'completed')
  ) s;
$$;

create or replace function public.same_occupying_crew(p_a uuid[], p_b uuid[])
returns boolean
language sql
immutable
as $$
  select coalesce(array_length(p_a, 1), 0) > 0
     and coalesce(array_length(p_a, 1), 0) = coalesce(array_length(p_b, 1), 0)
     and p_a = p_b;
$$;

create or replace function public.car_transit_layout(p_trip_id uuid, p_car_id uuid)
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
  v_prev := case when v_prev_trip is null then '{}'::uuid[] else public.occupying_crew_on_car_position(v_prev_trip, v_pos) end;
  v_next := case when v_next_trip is null then '{}'::uuid[] else public.occupying_crew_on_car_position(v_next_trip, v_pos) end;
  return json_build_object(
    'first_movement', not public.same_occupying_crew(v_here, v_prev),
    'include_home_base', not public.same_occupying_crew(v_here, v_next)
  );
end;
$$;

grant execute on function public.occupying_crew_on_car_position(uuid, public.car_position) to authenticated;
grant execute on function public.same_occupying_crew(uuid[], uuid[]) to authenticated;
grant execute on function public.car_transit_layout(uuid, uuid) to authenticated;

create or replace function public.ensure_staff_draft_for_assignment(p_assignment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asg public.assignments%rowtype;
  v_trip public.trips%rowtype;
  v_invoice uuid;
  v_name text;
  v_other uuid;
  v_other_name text;
  v_car public.car_position;
  v_layout json;
  v_first boolean;
  v_home boolean;
  v_labels text[];
  i int;
begin
  perform set_config('rariro.ensure_draft', '1', true);
  select * into v_asg from public.assignments where id = p_assignment_id;
  if v_asg.id is null or v_asg.status is distinct from 'live' then
    return null;
  end if;
  select id into v_invoice from public.invoices where assignment_id = p_assignment_id limit 1;
  if v_invoice is not null then
    return v_invoice;
  end if;
  select * into v_trip from public.trips where id = v_asg.trip_id;
  if v_trip.id is null then
    return null;
  end if;
  select position into v_car from public.trip_cars where id = v_asg.car_id;
  select full_name into v_name from public.profiles where id = v_asg.user_id;
  if v_name is null then
    return null;
  end if;
  select a.user_id, p.full_name
    into v_other, v_other_name
    from public.assignments a
    join public.profiles p on p.id = a.user_id
   where a.trip_id = v_asg.trip_id
     and a.car_id = v_asg.car_id
     and a.id is distinct from v_asg.id
     and a.status in ('pending_accept', 'accepted', 'live', 'completed')
   limit 1;
  v_layout := public.car_transit_layout(v_asg.trip_id, v_asg.car_id);
  v_first := coalesce((v_layout->>'first_movement')::boolean, true);
  v_home := coalesce((v_layout->>'include_home_base')::boolean, true);
  insert into public.invoices (
    origin, status, trip_id, assignment_id, owner_id, owner_role, car_position, trip_leg,
    owner_name, counterpart_id, counterpart_name, trip_reference, route, job_date, title,
    no_expenses, created_by
  ) values (
    'staff', 'draft', v_trip.id, v_asg.id, v_asg.user_id, v_asg.trip_role, v_car, v_trip.leg,
    v_name, v_other, v_other_name, v_trip.reference, v_trip.route, v_trip.job_date,
    trim(both ' · ' from concat_ws(' · ',
      case when v_trip.job_date is not null then to_char(v_trip.job_date, 'DD/MM/YYYY') end,
      case when v_trip.leg is not null then 'Leg ' || v_trip.leg::text end,
      v_trip.reference
    )),
    false, v_asg.user_id
  ) returning id into v_invoice;
  if v_first then
    if v_home then
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team finish task'
      ];
    end if;
  else
    if v_home then
      v_labels := array[
        'UK team start task at PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team start task at PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team finish task'
      ];
    end if;
  end if;
  for i in 1..array_length(v_labels, 1) loop
    insert into public.invoice_events (invoice_id, sort_order, label)
    values (v_invoice, i - 1, v_labels[i]);
  end loop;
  return v_invoice;
end;
$$;

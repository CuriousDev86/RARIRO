-- Transit layout is per person: you stay out only if you are committed
-- (accepted/live/completed) on the next sequential leg. Skipping a middle
-- leg — including a leftover pending seat — means this report goes home.
-- Live and unsent reports use the same rule.

create or replace function public.user_committed_on_car_position(p_trip_id uuid, p_position public.car_position, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.assignments a
    join public.trip_cars c on c.id = a.car_id
    where a.trip_id = p_trip_id
      and c.position = p_position
      and a.user_id = p_user_id
      and a.status in ('accepted', 'live', 'completed')
  );
$$;

drop function if exists public.car_transit_layout(uuid, uuid);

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
  v_prev_trip uuid;
  v_next_trip uuid;
begin
  select t.shift_id, t.leg, c.position
    into v_shift, v_leg, v_pos
    from public.trips t
    join public.trip_cars c on c.id = p_car_id and c.trip_id = t.id
   where t.id = p_trip_id;
  if v_pos is null or p_user_id is null then
    return json_build_object('first_movement', true, 'include_home_base', true);
  end if;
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
  return json_build_object(
    'first_movement', v_prev_trip is null or not public.user_committed_on_car_position(v_prev_trip, v_pos, p_user_id),
    'include_home_base', v_next_trip is null or not public.user_committed_on_car_position(v_next_trip, v_pos, p_user_id)
  );
end;
$$;

grant execute on function public.user_committed_on_car_position(uuid, public.car_position, uuid) to authenticated;
grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

create or replace function public.ensure_staff_draft_for_assignment(p_assignment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asg public.assignments%rowtype;
  v_trip public.trips%rowtype;
  v_car public.car_position;
  v_name text;
  v_other uuid;
  v_other_name text;
  v_invoice uuid;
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
  v_layout := public.car_transit_layout(v_asg.trip_id, v_asg.car_id, v_asg.user_id);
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

create or replace function public.copy_journey_to_partner_draft(p_from_invoice uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  src public.invoices%rowtype;
  dst public.invoices%rowtype;
  src_asg public.assignments%rowtype;
  drv_asg public.assignments%rowtype;
  v_layout json;
  v_labels text[];
  i int;
begin
  select * into src from public.invoices where id = p_from_invoice;
  if not found then
    raise exception 'invoice not found';
  end if;
  if src.owner_id is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  if src.owner_role is distinct from 'passenger' then
    raise exception 'only the passenger can copy the journey to the driver';
  end if;
  if src.status not in ('draft', 'returned') then
    raise exception 'your report is locked';
  end if;
  select * into src_asg from public.assignments where id = src.assignment_id;
  select * into drv_asg
  from public.assignments
  where trip_id = src_asg.trip_id
    and car_id = src_asg.car_id
    and trip_role = 'driver'
    and status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  limit 1;
  if drv_asg.id is null then
    raise exception 'no driver on this car';
  end if;
  select * into dst
  from public.invoices
  where assignment_id = drv_asg.id
    and owner_id = drv_asg.user_id
    and status in ('draft', 'returned')
  order by case status when 'returned' then 0 else 1 end, updated_at desc
  limit 1;
  if dst.id is null then
    if exists (
      select 1 from public.invoices
      where assignment_id = drv_asg.id and owner_id = drv_asg.user_id
    ) then
      raise exception 'the driver has already sent their report';
    end if;
    insert into public.invoices (
      origin, status, trip_id, assignment_id, owner_id, owner_role,
      car_position, trip_leg, owner_name, counterpart_id, counterpart_name,
      trip_reference, route, job_date, title, no_expenses, created_by
    )
    select
      'staff',
      'draft',
      t.id,
      drv_asg.id,
      drv_asg.user_id,
      'driver',
      tc.position,
      t.leg,
      drv.full_name,
      src.owner_id,
      src.owner_name,
      t.reference,
      t.route,
      t.job_date,
      src.title,
      false,
      drv_asg.user_id
    from public.trips t
    join public.trip_cars tc on tc.id = drv_asg.car_id
    join public.profiles drv on drv.id = drv_asg.user_id
    where t.id = drv_asg.trip_id
    returning * into dst;
  end if;
  if dst.id is null then
    raise exception 'could not create the driver report';
  end if;
  if dst.status not in ('draft', 'returned') then
    raise exception 'the driver has already sent their report';
  end if;

  v_layout := public.car_transit_layout(drv_asg.trip_id, drv_asg.car_id, drv_asg.user_id);
  v_labels := public.transit_labels_for_layout(
    coalesce((v_layout->>'first_movement')::boolean, true),
    coalesce((v_layout->>'include_home_base')::boolean, true)
  );
  for i in 1..coalesce(array_length(v_labels, 1), 0) loop
    insert into public.invoice_events (invoice_id, sort_order, label)
    select dst.id, i - 1, v_labels[i]
    where not exists (
      select 1
      from public.invoice_events d
      where d.invoice_id = dst.id
        and public.normalize_transit_label(d.label) = public.normalize_transit_label(v_labels[i])
    );
  end loop;

  insert into public.invoice_events (invoice_id, sort_order, label, location, occurred_at, odometer)
  select dst.id, s.sort_order, s.label, s.location, s.occurred_at, s.odometer
  from public.invoice_events s
  where s.invoice_id = src.id
    and not exists (
      select 1
      from public.invoice_events d
      where d.invoice_id = dst.id
        and public.normalize_transit_label(d.label) = public.normalize_transit_label(s.label)
    );

  update public.invoice_events d
  set location = s.location,
      occurred_at = s.occurred_at,
      odometer = s.odometer
  from (
    select distinct on (d2.id)
      d2.id as dest_id,
      s.location,
      s.occurred_at,
      s.odometer
    from public.invoice_events d2
    join public.invoice_events s
      on s.invoice_id = src.id
     and public.journey_copy_label_family(s.label) = public.journey_copy_label_family(d2.label)
    where d2.invoice_id = dst.id
    order by d2.id,
      (public.normalize_transit_label(s.label) = public.normalize_transit_label(d2.label)) desc,
      (s.occurred_at is not null) desc,
      (s.odometer is not null) desc,
      (nullif(btrim(coalesce(s.location, '')), '') is not null) desc,
      s.sort_order
  ) s
  where d.id = s.dest_id;

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

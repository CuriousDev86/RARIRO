-- Copy onto the driver’s current layout (returned drafts included).
-- Do not overwrite dest labels/sort_order. Map start-at-PUP ↔ arrived PUP ↔ on the way.

create or replace function public.journey_copy_label_family(p_label text)
returns text
language sql
immutable
as $$
  select case public.normalize_transit_label(p_label)
    when 'UK team on way to location' then 'start'
    when 'UK team arrived PUP' then 'start'
    when 'UK team start task at PUP' then 'start'
    else public.normalize_transit_label(p_label)
  end;
$$;

create or replace function public.transit_labels_for_layout(p_first boolean, p_home boolean)
returns text[]
language sql
immutable
as $$
  select case
    when coalesce(p_first, true) and coalesce(p_home, true) then array[
      'UK team on way to location',
      'UK team arrived PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team heading back to base',
      'UK team back at base'
    ]
    when coalesce(p_first, true) and not coalesce(p_home, true) then array[
      'UK team on way to location',
      'UK team arrived PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team finish task'
    ]
    when not coalesce(p_first, true) and coalesce(p_home, true) then array[
      'UK team start task at PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team heading back to base',
      'UK team back at base'
    ]
    else array[
      'UK team start task at PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team finish task'
    ]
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

  v_layout := public.car_transit_layout(drv_asg.trip_id, drv_asg.car_id);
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

grant execute on function public.journey_copy_label_family(text) to authenticated;
grant execute on function public.transit_labels_for_layout(boolean, boolean) to authenticated;
grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

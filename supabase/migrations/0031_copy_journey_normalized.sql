-- Copy passenger times onto the driver by normalized event name (PUP/DOP vs PuP/DoP)
-- and insert any rows the driver draft is missing so one copy fills the whole journey.

create or replace function public.normalize_transit_label(p_label text)
returns text
language sql
immutable
as $$
  select replace(replace(coalesce(p_label, ''), 'PuP', 'PUP'), 'DoP', 'DOP');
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
  limit 1;
  if dst.id is null then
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
      odometer = s.odometer,
      label = s.label,
      sort_order = s.sort_order
  from public.invoice_events s
  where d.invoice_id = dst.id
    and s.invoice_id = src.id
    and public.normalize_transit_label(d.label) = public.normalize_transit_label(s.label);

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.normalize_transit_label(text) to authenticated;
grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

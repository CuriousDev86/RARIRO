-- Invoice title, backlog dismiss, copy journey to driver, both-accept before start.
-- Run after 0009.

alter table public.invoices add column if not exists title text;
alter table public.invoices add column if not exists backlog_dismissed_at timestamptz;

create or replace function public.assignments_field_update_guard()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return NEW;
  end if;
  if OLD.user_id is distinct from auth.uid() and current_setting('rariro.crew_pull', true) is distinct from '1' then
    raise exception 'not allowed';
  end if;
  if OLD.status is not distinct from NEW.status then
    return NEW;
  end if;
  if NEW.user_id is distinct from OLD.user_id
    or NEW.trip_id is distinct from OLD.trip_id
    or NEW.car_id is distinct from OLD.car_id
    or NEW.trip_role is distinct from OLD.trip_role then
    raise exception 'cannot change assignment details';
  end if;
  if OLD.status = 'pending_accept' and NEW.status = 'accepted' then
    if exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and car_id = NEW.car_id
        and id is distinct from NEW.id
        and status = 'live'
    ) and not exists (
      select 1 from public.assignments
      where user_id = NEW.user_id and status = 'live'
    ) then
      NEW.status := 'live';
      NEW.live_origin := 'crew';
    end if;
    return NEW;
  end if;
  if OLD.status = 'accepted' and NEW.status = 'live' then
    if exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and car_id = NEW.car_id
        and status = 'pending_accept'
    ) then
      raise exception 'everyone in this car must accept before starting';
    end if;
    if exists (
      select 1 from public.assignments
      where user_id = NEW.user_id and status = 'live' and id is distinct from NEW.id
    ) then
      raise exception 'already on a live trip';
    end if;
    return NEW;
  end if;
  if OLD.status = 'live' and NEW.status = 'completed' then
    return NEW;
  end if;
  if OLD.status = 'live' and NEW.status = 'forfeited' then
    return NEW;
  end if;
  raise exception 'invalid assignment update';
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
    insert into public.invoice_events (invoice_id, sort_order, label)
    select dst.id, e.sort_order, e.label
    from public.invoice_events e
    where e.invoice_id = src.id;
  end if;
  if dst.id is null then
    raise exception 'could not create the driver report';
  end if;
  if dst.status not in ('draft', 'returned') then
    raise exception 'the driver has already sent their report';
  end if;
  update public.invoice_events d
  set location = s.location,
      occurred_at = s.occurred_at,
      odometer = s.odometer
  from public.invoice_events s
  where d.invoice_id = dst.id
    and s.invoice_id = src.id
    and d.sort_order = s.sort_order;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

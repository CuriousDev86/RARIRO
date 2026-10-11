-- Going Live always opens a staff draft for that seat, including people pulled Live with the starter.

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

create or replace function public.invoices_field_write_guard()
returns trigger
language plpgsql
as $$
declare
  rate numeric;
begin
  if current_setting('rariro.ensure_draft', true) = '1' then
    select hourly_rate into rate from public.profiles where id = NEW.owner_id;
    NEW.hourly_rate := rate;
    return NEW;
  end if;
  if auth.uid() is null or public.is_admin() then
    return NEW;
  end if;
  if NEW.origin is distinct from 'staff' then
    raise exception 'not allowed';
  end if;
  if NEW.owner_id is distinct from auth.uid() then
    if not (
      TG_OP = 'INSERT'
      and NEW.status = 'draft'
      and exists (
        select 1
        from public.assignments mine
        join public.assignments theirs
          on theirs.trip_id = mine.trip_id
         and theirs.car_id = mine.car_id
        where mine.user_id = auth.uid()
          and mine.trip_role = 'passenger'
          and theirs.user_id = NEW.owner_id
          and theirs.trip_role = 'driver'
          and theirs.id is not distinct from NEW.assignment_id
      )
    ) then
      raise exception 'not allowed';
    end if;
  end if;
  select hourly_rate into rate from public.profiles where id = NEW.owner_id;
  NEW.hourly_rate := rate;
  if TG_OP = 'INSERT' then
    if NEW.status is distinct from 'draft' then
      raise exception 'invalid invoice insert';
    end if;
    return NEW;
  end if;
  if OLD.owner_id is distinct from NEW.owner_id
    or OLD.origin is distinct from NEW.origin
    or OLD.assignment_id is distinct from NEW.assignment_id
    or OLD.trip_id is distinct from NEW.trip_id
    or OLD.created_by is distinct from NEW.created_by then
    raise exception 'cannot change invoice ownership';
  end if;
  if OLD.status in ('draft', 'returned') and NEW.status = OLD.status then
    return NEW;
  end if;
  if OLD.status in ('draft', 'returned') and NEW.status = 'in_review' then
    return NEW;
  end if;
  raise exception 'invalid invoice update';
end;
$$;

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
  v_last boolean;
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
  v_last := coalesce(public.trip_is_last_shift_leg(v_asg.trip_id), true);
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
  if v_last then
    v_labels := array[
      'UK team on way to location',
      'UK team arrived PuP',
      'UK team on route to DoP',
      'UK team arrived at DoP',
      'UK team departing for home base',
      'UK team at home base'
    ];
  else
    v_labels := array[
      'UK team on way to location',
      'UK team arrived PuP',
      'UK team on route to DoP',
      'UK team arrived at DoP'
    ];
  end if;
  for i in 1..array_length(v_labels, 1) loop
    insert into public.invoice_events (invoice_id, sort_order, label)
    values (v_invoice, i - 1, v_labels[i]);
  end loop;
  return v_invoice;
end;
$$;

create or replace function public.ensure_staff_draft_on_live()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if OLD.status is distinct from 'live' and NEW.status = 'live' then
    perform public.ensure_staff_draft_for_assignment(NEW.id);
  end if;
  return NEW;
end;
$$;

drop trigger if exists assignments_ensure_staff_draft on public.assignments;
create trigger assignments_ensure_staff_draft
  after update on public.assignments
  for each row execute function public.ensure_staff_draft_on_live();

do $$
declare
  r record;
begin
  for r in select id from public.assignments where status = 'live' loop
    perform public.ensure_staff_draft_for_assignment(r.id);
  end loop;
end;
$$;

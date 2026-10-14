-- Driver and passenger in one car send their reports together.
--
-- Each seat presses Ready. The first waits; when the second is Ready (and the
-- hours match) both go to review at once. A ready seat can retract and edit
-- until then. A seat that worked different hours files separately and sends
-- alone. Hours are worked out on the phone with the same rule the invoice
-- prints, then stored here so the second seat can compare.
--
-- The direct draft → in_review update stays allowed until the phone ships the
-- Ready screens. Safe to run more than once.

alter table public.invoices
  add column if not exists ready_at timestamptz,
  add column if not exists ready_hours numeric,
  add column if not exists ready_snapshot jsonb,
  add column if not exists files_separately boolean not null default false;

-- Field writes, now aware of Ready. Pair functions set rariro.pair_send.
create or replace function public.invoices_field_write_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  rate numeric;
begin
  if TG_OP = 'UPDATE' and NEW.status = 'returned' and OLD.status is distinct from 'returned' then
    NEW.ready_at := null;
    NEW.ready_hours := null;
    NEW.ready_snapshot := null;
  end if;
  if current_setting('rariro.ensure_draft', true) = '1' then
    select hourly_rate into rate from public.profiles where id = NEW.owner_id;
    NEW.hourly_rate := rate;
    return NEW;
  end if;
  if current_setting('rariro.pair_send', true) = '1' then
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
    if NEW.ready_at is not null or NEW.files_separately then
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
  if OLD.ready_at is distinct from NEW.ready_at
    or OLD.ready_hours is distinct from NEW.ready_hours
    or OLD.ready_snapshot is distinct from NEW.ready_snapshot
    or OLD.files_separately is distinct from NEW.files_separately then
    raise exception 'use Ready, Retract or File separately';
  end if;
  if OLD.ready_at is not null then
    raise exception 'you are ready — retract before editing';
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

-- Journey rows and expenses: the owner can read them, but only change them
-- while the report is editable and not marked Ready.
drop policy if exists events_via_invoice on public.invoice_events;
drop policy if exists events_select_via_invoice on public.invoice_events;
drop policy if exists events_write_via_invoice on public.invoice_events;
create policy events_select_via_invoice on public.invoice_events
  for select using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  );
create policy events_write_via_invoice on public.invoice_events
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  );

drop policy if exists expenses_via_invoice on public.expenses;
drop policy if exists expenses_select_via_invoice on public.expenses;
drop policy if exists expenses_write_via_invoice on public.expenses;
create policy expenses_select_via_invoice on public.expenses
  for select using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  );
create policy expenses_write_via_invoice on public.expenses
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  );

-- The other seat’s report in the same car on the same trip, if any.
create or replace function public.invoice_pair_partner(p_invoice uuid)
returns uuid
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select p.id
  from public.invoices i
  join public.assignments ma on ma.id = i.assignment_id
  join public.assignments pa
    on pa.trip_id = ma.trip_id
   and pa.car_id = ma.car_id
   and pa.id <> ma.id
   and pa.status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  join public.invoices p
    on p.assignment_id = pa.id
   and p.owner_id = pa.user_id
   and p.origin = 'staff'
   and p.backlog_dismissed_at is null
  where i.id = p_invoice
  order by case p.status when 'returned' then 0 when 'draft' then 1 else 2 end, p.updated_at desc
  limit 1;
$$;

create or replace function public.invoice_pair_lock(p_invoice uuid)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
begin
  select * into me from public.invoices where id = p_invoice;
  if not found or me.owner_id is distinct from auth.uid() or me.origin is distinct from 'staff' then
    raise exception 'not allowed';
  end if;
  v_partner := public.invoice_pair_partner(p_invoice);
  perform 1 from public.invoices
  where id in (p_invoice, v_partner)
  order by id
  for update;
  perform set_config('rariro.pair_send', '1', true);
  return v_partner;
end;
$$;

create or replace function public.invoice_pair_send(p_invoice uuid)
returns void
language sql
security definer
set search_path = public
set row_security = off
as $$
  update public.invoices
  set status = 'in_review',
      ready_at = coalesce(ready_at, now()),
      last_submitted_snapshot = coalesce(ready_snapshot, last_submitted_snapshot)
  where id = p_invoice
    and status in ('draft', 'returned');
$$;

create or replace function public.mark_invoice_ready(p_invoice uuid, p_hours numeric, p_snapshot jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
  them public.invoices%rowtype;
  paired boolean;
  them_ready boolean;
  them_sent boolean;
begin
  v_partner := public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') then
    raise exception 'this report has already been sent';
  end if;
  if me.ready_at is not null then
    raise exception 'you are already ready — retract to make changes';
  end if;
  update public.invoices
  set ready_at = now(), ready_hours = round(p_hours, 2), ready_snapshot = p_snapshot
  where id = p_invoice;

  if v_partner is not null then
    select * into them from public.invoices where id = v_partner;
  end if;
  paired := them.id is not null and not me.files_separately and not them.files_separately;
  if not paired then
    perform public.invoice_pair_send(p_invoice);
    return jsonb_build_object('state', 'sent');
  end if;

  them_ready := them.status in ('draft', 'returned') and them.ready_at is not null;
  them_sent := them.status in ('in_review', 'accepted', 'exported');
  if not them_ready and not them_sent then
    return jsonb_build_object('state', 'waiting');
  end if;
  if them.ready_hours is not null and round(p_hours, 2) is distinct from round(them.ready_hours, 2) then
    raise exception 'your hours (%) don’t match the %’s report (%) — fix your times, or file separately',
      round(p_hours, 2), them.owner_role, round(them.ready_hours, 2);
  end if;
  perform public.invoice_pair_send(p_invoice);
  if them_ready then
    perform public.invoice_pair_send(v_partner);
  end if;
  return jsonb_build_object('state', 'sent');
end;
$$;

create or replace function public.retract_invoice_ready(p_invoice uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  me public.invoices%rowtype;
begin
  perform public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') or me.ready_at is null then
    raise exception 'there is nothing to retract';
  end if;
  update public.invoices
  set ready_at = null, ready_hours = null, ready_snapshot = null
  where id = p_invoice;
  return jsonb_build_object('state', 'draft');
end;
$$;

-- Turning this on releases a partner who was waiting: they send alone.
create or replace function public.set_invoice_files_separately(p_invoice uuid, p_separately boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
  them public.invoices%rowtype;
begin
  v_partner := public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') then
    raise exception 'this report has already been sent';
  end if;
  if me.ready_at is not null then
    raise exception 'you are ready — retract before changing this';
  end if;
  update public.invoices set files_separately = p_separately where id = p_invoice;
  if p_separately and v_partner is not null then
    select * into them from public.invoices where id = v_partner;
    if them.status in ('draft', 'returned') and them.ready_at is not null and not them.files_separately then
      perform public.invoice_pair_send(v_partner);
    end if;
  end if;
  return jsonb_build_object('files_separately', p_separately);
end;
$$;

-- What the phone needs to show the pair (the seat cannot SELECT the partner’s report).
create or replace function public.invoice_pair_state(p_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  me public.invoices%rowtype;
  them public.invoices%rowtype;
  v_partner uuid;
begin
  select * into me from public.invoices where id = p_invoice;
  if not found or me.owner_id is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  v_partner := public.invoice_pair_partner(p_invoice);
  if v_partner is null then
    return jsonb_build_object('partner', null);
  end if;
  select * into them from public.invoices where id = v_partner;
  return jsonb_build_object(
    'partner', jsonb_build_object(
      'role', them.owner_role,
      'name', them.owner_name,
      'status', them.status,
      'ready_at', them.ready_at,
      'files_separately', them.files_separately,
      'hours', them.ready_hours
    )
  );
end;
$$;

-- Copy to driver: also locked once the driver has pressed Ready.
create or replace function public.driver_journey_copy_state(p_from_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  src public.invoices%rowtype;
  src_asg public.assignments%rowtype;
  drv_asg public.assignments%rowtype;
  dst_status text;
  dst_ready timestamptz;
begin
  select * into src from public.invoices where id = p_from_invoice;
  if not found or src.owner_id is distinct from auth.uid() then
    return jsonb_build_object('copyable', false);
  end if;
  if src.owner_role is distinct from 'passenger' then
    return jsonb_build_object('copyable', false);
  end if;
  select * into src_asg from public.assignments where id = src.assignment_id;
  if src_asg.id is null then
    return jsonb_build_object('copyable', false);
  end if;
  select * into drv_asg
  from public.assignments
  where trip_id = src_asg.trip_id
    and car_id = src_asg.car_id
    and trip_role = 'driver'
    and status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  limit 1;
  if drv_asg.id is null then
    return jsonb_build_object('copyable', false);
  end if;
  select i.status, i.ready_at into dst_status, dst_ready
  from public.invoices i
  where i.assignment_id = drv_asg.id
    and i.owner_id = drv_asg.user_id
  order by case i.status when 'returned' then 0 when 'draft' then 1 else 2 end, i.updated_at desc
  limit 1;
  if dst_status is null or (dst_status in ('draft', 'returned') and dst_ready is null) then
    return jsonb_build_object('copyable', true, 'driver_status', dst_status);
  end if;
  return jsonb_build_object('copyable', false, 'driver_status', dst_status, 'driver_ready', dst_ready is not null);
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
  if dst.ready_at is not null then
    raise exception 'the driver has already marked their report ready';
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

revoke all on function public.invoice_pair_partner(uuid) from public, anon, authenticated;
revoke all on function public.invoice_pair_lock(uuid) from public, anon, authenticated;
revoke all on function public.invoice_pair_send(uuid) from public, anon, authenticated;
revoke all on function public.mark_invoice_ready(uuid, numeric, jsonb) from public, anon;
grant execute on function public.mark_invoice_ready(uuid, numeric, jsonb) to authenticated;
revoke all on function public.retract_invoice_ready(uuid) from public, anon;
grant execute on function public.retract_invoice_ready(uuid) to authenticated;
revoke all on function public.set_invoice_files_separately(uuid, boolean) from public, anon;
grant execute on function public.set_invoice_files_separately(uuid, boolean) to authenticated;
revoke all on function public.invoice_pair_state(uuid) from public, anon;
grant execute on function public.invoice_pair_state(uuid) to authenticated;
revoke all on function public.driver_journey_copy_state(uuid) from public, anon;
grant execute on function public.driver_journey_copy_state(uuid) to authenticated;
revoke all on function public.copy_journey_to_partner_draft(uuid) from public, anon;
grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

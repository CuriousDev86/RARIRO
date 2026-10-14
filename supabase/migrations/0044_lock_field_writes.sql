-- Field users could change their seat (trip, car, role) as long as the status
-- stayed the same, and could change owner_role / car / trip details on their own
-- report (e.g. a passenger marking themselves driver to claim mileage).
-- Field report edits are now limited to title, no-expenses and dismiss.

create or replace function public.assignments_field_update_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return NEW;
  end if;
  if OLD.user_id is distinct from auth.uid() and current_setting('rariro.crew_pull', true) is distinct from '1' then
    raise exception 'not allowed';
  end if;
  if NEW.user_id is distinct from OLD.user_id
    or NEW.trip_id is distinct from OLD.trip_id
    or NEW.car_id is distinct from OLD.car_id
    or NEW.trip_role is distinct from OLD.trip_role then
    raise exception 'cannot change assignment details';
  end if;
  if OLD.status is not distinct from NEW.status then
    return NEW;
  end if;
  if OLD.status = 'pending_accept' and NEW.status = 'accepted' then
    if exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and id is distinct from NEW.id
        and status = 'live'
    ) and not exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and status = 'pending_accept'
        and id is distinct from NEW.id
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
        and status = 'pending_accept'
    ) then
      raise exception 'everyone on this trip must accept before starting';
    end if;
    if exists (
      select 1 from public.assignments
      where user_id = NEW.user_id and status = 'live' and id is distinct from NEW.id
    ) then
      raise exception 'already on a live trip';
    end if;
    if not public.shift_previous_legs_done(NEW.trip_id) then
      raise exception 'complete the previous leg before starting this one';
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

create or replace function public.invoices_field_write_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  rate numeric;
  v_asg record;
  editable constant text[] := array['title', 'no_expenses', 'backlog_dismissed_at', 'updated_at', 'hourly_rate', 'status'];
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
    if NEW.assignment_id is not null then
      select a.user_id, a.trip_id, a.trip_role, c.position, t.leg, t.reference, t.route, t.job_date
        into v_asg
        from public.assignments a
        join public.trip_cars c on c.id = a.car_id
        join public.trips t on t.id = a.trip_id
       where a.id = NEW.assignment_id;
      if v_asg.user_id is distinct from NEW.owner_id then
        raise exception 'not allowed';
      end if;
      NEW.trip_id := v_asg.trip_id;
      NEW.owner_role := v_asg.trip_role;
      NEW.car_position := v_asg.position;
      NEW.trip_leg := v_asg.leg;
      NEW.trip_reference := v_asg.reference;
      NEW.route := v_asg.route;
      NEW.job_date := v_asg.job_date;
    end if;
    NEW.owner_name := coalesce((select full_name from public.profiles where id = NEW.owner_id), NEW.owner_name);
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
  if (to_jsonb(NEW) - editable) is distinct from (to_jsonb(OLD) - editable) then
    raise exception 'only the title and expenses can be changed on this report';
  end if;
  if OLD.ready_at is not null then
    raise exception 'you are ready — retract before editing';
  end if;
  if OLD.status in ('draft', 'returned') and NEW.status = OLD.status then
    return NEW;
  end if;
  if NEW.status = 'in_review' then
    raise exception 'press Ready to send this report — update the app if you do not see it';
  end if;
  raise exception 'invalid invoice update';
end;
$$;

revoke all on function public.assignments_field_update_guard() from public, anon, authenticated;
revoke all on function public.invoices_field_write_guard() from public, anon, authenticated;

-- Audit rows are written by the admin server only; nobody may log under another name.
drop policy if exists audit_insert_authenticated on public.audit_log;
create policy audit_insert_authenticated on public.audit_log
  for insert with check (public.is_admin() and actor_id = (select auth.uid()));

-- Partner line on the phone shows the partner's current name.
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
      'name', coalesce((select full_name from public.profiles where id = them.owner_id), them.owner_name),
      'status', them.status,
      'ready_at', them.ready_at,
      'files_separately', them.files_separately,
      'hours', them.ready_hours
    )
  );
end;
$$;

revoke all on function public.invoice_pair_state(uuid) from public, anon;
grant execute on function public.invoice_pair_state(uuid) to authenticated;

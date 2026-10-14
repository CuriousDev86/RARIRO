-- Field reports reach review only through Ready (mark_invoice_ready), so the
-- driver and passenger in one car always send together with matching hours.
-- The old direct draft/returned -> in_review update is no longer allowed.
-- Safe to rerun.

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
  if NEW.status = 'in_review' then
    raise exception 'press Ready to send this report — update the app if you do not see it';
  end if;
  raise exception 'invalid invoice update';
end;
$$;

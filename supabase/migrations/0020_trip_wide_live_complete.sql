-- One Start takes every accepted seat on the trip Live (both cars).
-- One Complete ends every Live seat. Forfeit stays personal.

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

create or replace function public.pull_same_car_crew()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP <> 'UPDATE' then
    return NEW;
  end if;
  perform set_config('rariro.crew_pull', '1', true);
  if OLD.status is distinct from 'live' and NEW.status = 'live' then
    update public.assignments
    set status = 'live', live_origin = 'crew'
    where trip_id = NEW.trip_id
      and id is distinct from NEW.id
      and status = 'accepted'
      and not exists (
        select 1 from public.assignments other
        where other.user_id = assignments.user_id
          and other.status = 'live'
          and other.id is distinct from assignments.id
      );
  elsif OLD.status = 'live' and NEW.status = 'completed' then
    update public.assignments
    set status = 'completed'
    where trip_id = NEW.trip_id
      and id is distinct from NEW.id
      and status = 'live';
  end if;
  return NEW;
end;
$$;

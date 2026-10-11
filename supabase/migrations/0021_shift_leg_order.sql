-- Later legs on a shift may be accepted early. Start waits until earlier legs are completed.

create or replace function public.shift_previous_legs_done(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.trips this_trip
    join public.trips earlier
      on earlier.shift_id = this_trip.shift_id
     and earlier.leg < this_trip.leg
    where this_trip.id = p_trip_id
      and (
        exists (
          select 1 from public.assignments a
          where a.trip_id = earlier.id
            and a.status in ('pending_accept', 'accepted', 'live')
        )
        or not exists (
          select 1 from public.assignments a
          where a.trip_id = earlier.id
            and a.status = 'completed'
        )
      )
  );
$$;

grant execute on function public.shift_previous_legs_done(uuid) to authenticated;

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

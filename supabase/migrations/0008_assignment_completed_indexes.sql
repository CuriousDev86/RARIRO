-- Run only after 0007 has succeeded in its own query.

drop index if exists public.assignments_open_seat;
drop index if exists public.assignments_open_person;

create unique index assignments_open_seat on public.assignments (trip_id, car_id, trip_role)
  where status in ('pending_accept', 'accepted', 'live', 'completed');
create unique index assignments_open_person on public.assignments (trip_id, user_id)
  where status in ('pending_accept', 'accepted', 'live', 'completed');

create or replace function public.on_same_open_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.assignments
    where trip_id = p_trip_id
      and user_id = auth.uid()
      and status in ('pending_accept', 'accepted', 'live', 'completed')
  );
$$;

create or replace function public.assignments_field_update_guard()
returns trigger
language plpgsql
as $$
begin
  if public.is_admin() then
    return NEW;
  end if;
  if OLD.user_id is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  if NEW.user_id is distinct from OLD.user_id
    or NEW.trip_id is distinct from OLD.trip_id
    or NEW.car_id is distinct from OLD.car_id
    or NEW.trip_role is distinct from OLD.trip_role then
    raise exception 'cannot change assignment details';
  end if;
  if OLD.status = 'pending_accept' and NEW.status = 'accepted' then
    return NEW;
  end if;
  if OLD.status = 'accepted' and NEW.status = 'live' then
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

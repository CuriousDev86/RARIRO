-- Closing a trip as history completes every live or accepted seat.
-- Field Past jobs then shows Completed, not Live.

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
  if current_setting('rariro.closing_trip', true) = '1' then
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

create or replace function public.complete_assignments_on_trip_close()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if NEW.status = 'closed' and OLD.status is distinct from 'closed' then
    perform set_config('rariro.closing_trip', '1', true);
    update public.assignments
    set status = 'completed'
    where trip_id = NEW.id
      and status in ('live', 'accepted');
  end if;
  return NEW;
end;
$$;

drop trigger if exists complete_assignments_on_trip_close on public.trips;
create trigger complete_assignments_on_trip_close
  after update of status on public.trips
  for each row execute function public.complete_assignments_on_trip_close();

update public.assignments a
set status = 'completed'
from public.trips t
where a.trip_id = t.id
  and t.status = 'closed'
  and a.status in ('live', 'accepted');

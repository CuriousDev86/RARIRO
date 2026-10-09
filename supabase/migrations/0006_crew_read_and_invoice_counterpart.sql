-- Field users may see who else is on their trip (seat only, not PII).
-- Invoice insert fills counterpart from the other occupying seat on the same car.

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
      and status in ('pending_accept', 'accepted', 'live')
  );
$$;

drop policy if exists assignments_same_trip_read on public.assignments;
create policy assignments_same_trip_read on public.assignments
  for select using (public.on_same_open_trip(trip_id));

create or replace function public.fill_invoice_counterpart()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_car uuid;
  v_other uuid;
  v_name text;
begin
  if NEW.counterpart_id is not null or NEW.assignment_id is null then
    return NEW;
  end if;
  select car_id into v_car from public.assignments where id = NEW.assignment_id;
  select a.user_id, p.full_name
    into v_other, v_name
  from public.assignments a
  join public.profiles p on p.id = a.user_id
  where a.car_id = v_car
    and a.id is distinct from NEW.assignment_id
    and a.status in ('pending_accept', 'accepted', 'live')
  limit 1;
  if v_other is not null and v_other is distinct from NEW.owner_id then
    NEW.counterpart_id := v_other;
    if NEW.counterpart_name is null then
      NEW.counterpart_name := v_name;
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists invoices_fill_counterpart on public.invoices;
create trigger invoices_fill_counterpart
  before insert on public.invoices
  for each row execute function public.fill_invoice_counterpart();

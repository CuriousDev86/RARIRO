-- Counterpart on an invoice is the other occupying seat in the same car,
-- including after the job is completed.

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
  if NEW.assignment_id is null then
    return NEW;
  end if;
  if NEW.counterpart_id is not null and NEW.counterpart_name is not null then
    return NEW;
  end if;
  select car_id into v_car from public.assignments where id = NEW.assignment_id;
  select a.user_id, p.full_name
    into v_other, v_name
  from public.assignments a
  join public.profiles p on p.id = a.user_id
  where a.car_id = v_car
    and a.id is distinct from NEW.assignment_id
    and a.status in ('pending_accept', 'accepted', 'live', 'completed')
  limit 1;
  if v_other is not null and v_other is distinct from NEW.owner_id then
    if NEW.counterpart_id is null then
      NEW.counterpart_id := v_other;
    end if;
    if NEW.counterpart_name is null then
      NEW.counterpart_name := v_name;
    end if;
  end if;
  return NEW;
end;
$$;

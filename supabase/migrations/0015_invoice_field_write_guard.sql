-- Field users may save a draft/returned report or submit it for review.
-- They cannot accept, export, or change ownership. Hourly rate always comes from their profile.

drop policy if exists invoices_staff_update_own_editable on public.invoices;
create policy invoices_staff_update_own_editable on public.invoices
  for update using (
    public.is_admin()
    or (
      owner_id = auth.uid()
      and origin = 'staff'
      and status in ('draft', 'returned')
    )
  )
  with check (
    public.is_admin()
    or (
      owner_id = auth.uid()
      and origin = 'staff'
      and status in ('draft', 'returned', 'in_review')
    )
  );

create or replace function public.invoices_field_write_guard()
returns trigger
language plpgsql
as $$
declare
  rate numeric;
begin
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

drop trigger if exists invoices_field_write_guard on public.invoices;
create trigger invoices_field_write_guard
  before insert or update on public.invoices
  for each row execute function public.invoices_field_write_guard();

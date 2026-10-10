-- Admin-set GBP hourly rate on the field profile. Copied onto invoices when a report is filed.

alter table public.profiles add column if not exists hourly_rate numeric;
alter table public.invoices add column if not exists hourly_rate numeric;

create or replace function public.profiles_self_update_guard()
returns trigger
language plpgsql
as $$
begin
  if NEW.account_role is distinct from OLD.account_role then
    raise exception 'account role cannot be changed';
  end if;
  if not (public.is_admin() or auth.role() = 'service_role') then
    NEW.email := OLD.email;
    NEW.full_name := OLD.full_name;
    NEW.hourly_rate := OLD.hourly_rate;
  end if;
  NEW.created_by := OLD.created_by;
  return NEW;
end;
$$;

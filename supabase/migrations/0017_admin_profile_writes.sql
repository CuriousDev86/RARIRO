-- Admin must be able to update other people's name, email, and hourly rate.
-- profiles_update_self only allowed id = auth.uid(), so People saves were silent no-ops.

drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles
  for update using (public.is_admin())
  with check (public.is_admin());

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

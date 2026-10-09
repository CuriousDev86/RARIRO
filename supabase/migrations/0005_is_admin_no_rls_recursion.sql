-- Fixes "stack depth limit exceeded" when a field user reads trips or accepts.
-- is_admin() used to SELECT profiles, and the profiles policy called is_admin() again.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and account_role = 'admin'
  );
$$;

-- In-app notices when admin returns or exports a staff invoice.
-- Email is sent by the admin web app, not by this table.

create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  invoice_id uuid references public.invoices (id) on delete set null,
  kind text not null check (kind in ('invoice_returned', 'invoice_exported')),
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notices_user_created on public.notices (user_id, created_at desc);

alter table public.notices enable row level security;

drop policy if exists notices_select_own_or_admin on public.notices;
create policy notices_select_own_or_admin on public.notices
  for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists notices_insert_admin on public.notices;
create policy notices_insert_admin on public.notices
  for insert with check (public.is_admin());

drop policy if exists notices_update_own on public.notices;
create policy notices_update_own on public.notices
  for update using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

create or replace function public.notices_owner_update_guard()
returns trigger
language plpgsql
as $$
begin
  if not public.is_admin() then
    NEW.user_id := OLD.user_id;
    NEW.invoice_id := OLD.invoice_id;
    NEW.kind := OLD.kind;
    NEW.title := OLD.title;
    NEW.body := OLD.body;
    NEW.created_at := OLD.created_at;
  end if;
  return NEW;
end;
$$;

drop trigger if exists notices_owner_update_guard on public.notices;
create trigger notices_owner_update_guard
  before update on public.notices
  for each row execute function public.notices_owner_update_guard();

grant select, insert, update on table public.notices to authenticated;

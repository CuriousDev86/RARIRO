-- RARIRO OPS — single-company install
-- One deployment per customer. No tenant_id.

create extension if not exists "pgcrypto";

create type public.user_role as enum ('admin', 'driver', 'passenger');
create type public.invoice_origin as enum ('staff', 'admin');
create type public.invoice_status as enum ('draft', 'in_review', 'returned', 'accepted', 'exported');
create type public.export_kind as enum ('standard', 'forced');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null,
  full_name text not null,
  email text not null unique,
  password_change_suggested boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint field_or_admin check (role in ('admin', 'driver', 'passenger'))
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invoice_email text,
  created_at timestamptz not null default now()
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  origin public.invoice_origin not null,
  status public.invoice_status not null default 'draft',
  owner_id uuid not null references public.profiles (id),
  counterpart_id uuid references public.profiles (id),
  client_id uuid references public.clients (id),
  trip_reference text,
  route text,
  job_date date,
  no_expenses boolean not null default false,
  last_submitted_snapshot jsonb,
  return_reason text,
  export_kind public.export_kind,
  exported_at timestamptz,
  exported_by uuid references public.profiles (id),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint owner_is_not_counterpart check (counterpart_id is distinct from owner_id)
);

create table public.invoice_events (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  sort_order int not null,
  label text not null,
  location text,
  occurred_at timestamptz,
  odometer numeric,
  mileage_photo_path text,
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  occurred_at timestamptz,
  details text not null,
  location text,
  amount numeric not null default 0,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id),
  invoice_id uuid references public.invoices (id) on delete set null,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.current_role()
returns public.user_role
language sql
stable
as $$
  select role from public.profiles where id = auth.uid();
$$;

alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_events enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_log enable row level security;

-- Profiles: users see themselves; admins see all. No self-insert (admin API / service role creates users).
create policy profiles_select_self_or_admin on public.profiles
  for select using (id = auth.uid() or public.is_admin());

create policy profiles_update_self_password_flag on public.profiles
  for update using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

create policy clients_admin_all on public.clients
  for all using (public.is_admin()) with check (public.is_admin());

create policy clients_field_read on public.clients
  for select using (auth.uid() is not null);

-- Working list: staff see own staff-origin invoices that are not yet exported.
create policy invoices_staff_select_working on public.invoices
  for select using (
    public.is_admin()
    or (
      owner_id = auth.uid()
      and origin = 'staff'
      and status in ('draft', 'in_review', 'returned', 'accepted')
    )
    or (
      owner_id = auth.uid()
      and status = 'exported'
    )
  );

create policy invoices_staff_insert_own on public.invoices
  for insert with check (
    public.is_admin()
    or (
      origin = 'staff'
      and owner_id = auth.uid()
      and created_by = auth.uid()
      and status = 'draft'
    )
  );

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
    )
  );

create policy events_via_invoice on public.invoice_events
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = auth.uid() and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = auth.uid() and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = auth.uid() and i.origin = 'staff' and i.status in ('draft', 'returned'))
        )
    )
  );

create policy expenses_via_invoice on public.expenses
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = auth.uid() and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = auth.uid() and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = auth.uid() and i.origin = 'staff' and i.status in ('draft', 'returned'))
        )
    )
  );

create policy audit_admin_read on public.audit_log
  for select using (public.is_admin());

create policy audit_insert_authenticated on public.audit_log
  for insert with check (auth.uid() is not null);

-- Mileage photos are private; path is stored on invoice_events.mileage_photo_path
insert into storage.buckets (id, name, public)
values ('mileage-photos', 'mileage-photos', false)
on conflict (id) do nothing;

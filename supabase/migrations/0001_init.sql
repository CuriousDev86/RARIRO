-- RARIRO OPS — single-company install
-- One deployment per customer. No tenant_id.
-- DEV NOTE: Field users are account_role = field. Driver/passenger is assignment.trip_role.
-- PII (phone, personal car, bank) is only selectable by self or admin (see RLS).
-- Counterpart names are stored on invoices so field users never need to read another profile.

create extension if not exists "pgcrypto";

create type public.account_role as enum ('admin', 'field');
create type public.trip_role as enum ('driver', 'passenger');
create type public.car_position as enum ('lead', 'rear');
create type public.trip_status as enum ('draft', 'open', 'closed');
create type public.assignment_status as enum ('pending_accept', 'accepted', 'live', 'completed', 'forfeited', 'released');
create type public.invoice_origin as enum ('staff', 'admin');
create type public.invoice_status as enum ('draft', 'in_review', 'returned', 'accepted', 'exported');
create type public.export_kind as enum ('standard', 'forced');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  account_role public.account_role not null,
  full_name text not null,
  email text not null unique,
  phone text,
  personal_vehicle_label text,
  personal_vehicle_registration text,
  bank_account_name text,
  bank_account_number text,
  bank_sort_code text,
  password_change_suggested boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invoice_email text,
  created_at timestamptz not null default now()
);

-- Customer / INTL reference can repeat across legs. Uniqueness is (reference, leg).
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  reference text not null,
  leg int not null default 1,
  job_date date,
  route text,
  client_id uuid references public.clients (id),
  status public.trip_status not null default 'draft',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint leg_positive check (leg >= 1),
  unique (reference, leg)
);

create table public.trip_cars (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  position public.car_position not null,
  vehicle_label text,
  unique (trip_id, position)
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  car_id uuid not null references public.trip_cars (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  trip_role public.trip_role not null,
  status public.assignment_status not null default 'pending_accept',
  created_at timestamptz not null default now()
);

-- Forfeited / retracted rows stay for history but free the seat.
create unique index assignments_open_seat on public.assignments (trip_id, car_id, trip_role)
  where status in ('pending_accept', 'accepted', 'live', 'completed');
create unique index assignments_open_person on public.assignments (trip_id, user_id)
  where status in ('pending_accept', 'accepted', 'live', 'completed');

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  origin public.invoice_origin not null,
  status public.invoice_status not null default 'draft',
  trip_id uuid references public.trips (id),
  assignment_id uuid references public.assignments (id),
  owner_id uuid not null references public.profiles (id),
  owner_role public.trip_role not null,
  car_position public.car_position,
  trip_leg int,
  owner_name text not null,
  counterpart_id uuid references public.profiles (id),
  counterpart_name text,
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
  trip_id uuid references public.trips (id) on delete set null,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

-- SECURITY DEFINER: must not go through profiles RLS (that policy calls is_admin()).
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

alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.trips enable row level security;
alter table public.trip_cars enable row level security;
alter table public.assignments enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_events enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_log enable row level security;

-- PII: self or admin only. Field users never read another person's bank/car/phone.
create policy profiles_select_self_or_admin on public.profiles
  for select using (id = auth.uid() or public.is_admin());

create policy profiles_update_self on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());

-- Field users must not change account_role or email via the client.
create or replace function public.profiles_self_update_guard()
returns trigger
language plpgsql
as $$
begin
  if NEW.account_role is distinct from OLD.account_role then
    raise exception 'account role cannot be changed';
  end if;
  if NEW.email is distinct from OLD.email then
    raise exception 'email cannot be changed here';
  end if;
  NEW.created_by := OLD.created_by;
  return NEW;
end;
$$;

create trigger profiles_self_update_guard
  before update on public.profiles
  for each row execute function public.profiles_self_update_guard();

create policy clients_admin_all on public.clients
  for all using (public.is_admin()) with check (public.is_admin());

create policy clients_field_read on public.clients
  for select using (auth.uid() is not null);

create policy trips_admin_all on public.trips
  for all using (public.is_admin()) with check (public.is_admin());

create policy trips_assigned_read on public.trips
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trips.id and a.user_id = auth.uid()
    )
  );

create policy trip_cars_admin_all on public.trip_cars
  for all using (public.is_admin()) with check (public.is_admin());

create policy trip_cars_assigned_read on public.trip_cars
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trip_cars.trip_id and a.user_id = auth.uid()
    )
  );

create policy assignments_admin_all on public.assignments
  for all using (public.is_admin()) with check (public.is_admin());

create policy assignments_self_read on public.assignments
  for select using (user_id = auth.uid() or public.is_admin());

-- Field user: accept, start (one live), or forfeit live. Admin retracts via delete.
create policy assignments_self_accept on public.assignments
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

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

create trigger assignments_field_update_guard
  before update on public.assignments
  for each row execute function public.assignments_field_update_guard();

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

insert into storage.buckets (id, name, public)
values ('mileage-photos', 'mileage-photos', false)
on conflict (id) do nothing;

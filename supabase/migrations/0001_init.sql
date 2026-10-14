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
  hourly_rate numeric,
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

-- A shift is one duty away from home. Each trip on it is a numbered leg with its own reference.
create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

-- Customer / INTL reference can repeat across legs. Uniqueness is (reference, leg).
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts (id),
  reference text not null,
  leg int not null default 1,
  job_date date,
  route text,
  client_id uuid references public.clients (id),
  status public.trip_status not null default 'draft',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint leg_positive check (leg >= 1),
  unique (shift_id, leg),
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
  live_origin text not null default 'self' check (live_origin in ('self', 'crew')),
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
  title text,
  backlog_dismissed_at timestamptz,
  no_expenses boolean not null default false,
  hourly_rate numeric,
  last_submitted_snapshot jsonb,
  ready_at timestamptz,
  ready_hours numeric,
  ready_snapshot jsonb,
  files_separately boolean not null default false,
  return_reason text,
  export_kind public.export_kind,
  exported_at timestamptz,
  exported_by uuid references public.profiles (id),
  printed_snapshot jsonb,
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

create table public.notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  invoice_id uuid references public.invoices (id) on delete set null,
  kind text not null check (kind in ('invoice_returned', 'invoice_exported')),
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notices_user_created on public.notices (user_id, created_at desc);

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
alter table public.shifts enable row level security;
alter table public.trips enable row level security;
alter table public.trip_cars enable row level security;
alter table public.assignments enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_events enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_log enable row level security;
alter table public.notices enable row level security;

-- PII: self or admin only. Field users never read another person's bank/car/phone.
create policy profiles_select_self_or_admin on public.profiles
  for select using (id = (select auth.uid()) or public.is_admin());

create policy profiles_update_self on public.profiles
  for update using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy profiles_admin_update on public.profiles
  for update using (public.is_admin())
  with check (public.is_admin());

-- Field users must not change account_role, email, name, or hourly rate. Admin may change email and name.
create or replace function public.profiles_self_update_guard()
returns trigger
language plpgsql
set search_path = public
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

create trigger profiles_self_update_guard
  before update on public.profiles
  for each row execute function public.profiles_self_update_guard();

create policy clients_admin_all on public.clients
  for all using (public.is_admin()) with check (public.is_admin());

create policy clients_field_read on public.clients
  for select using ((select auth.uid()) is not null);

create policy shifts_admin_all on public.shifts
  for all using (public.is_admin()) with check (public.is_admin());

create policy shifts_assigned_read on public.shifts
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.trips t
      join public.assignments a on a.trip_id = t.id
      where t.shift_id = shifts.id and a.user_id = (select auth.uid())
    )
  );

create policy trips_admin_all on public.trips
  for all using (public.is_admin()) with check (public.is_admin());

create policy trips_assigned_read on public.trips
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trips.id and a.user_id = (select auth.uid())
    )
  );

create policy trip_cars_admin_all on public.trip_cars
  for all using (public.is_admin()) with check (public.is_admin());

create policy trip_cars_assigned_read on public.trip_cars
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trip_cars.trip_id and a.user_id = (select auth.uid())
    )
  );

create policy assignments_admin_all on public.assignments
  for all using (public.is_admin()) with check (public.is_admin());

create policy assignments_self_read on public.assignments
  for select using (user_id = (select auth.uid()) or public.is_admin());

-- Field user: accept, start (one live), or forfeit live. Admin retracts via delete.
create policy assignments_self_accept on public.assignments
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Field users may see who else is on their trip (seat only, not PII).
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
      and status in ('pending_accept', 'accepted', 'live', 'completed')
  );
$$;
revoke all on function public.on_same_open_trip(uuid) from public, anon;
grant execute on function public.on_same_open_trip(uuid) to authenticated;

create policy assignments_same_trip_read on public.assignments
  for select using (public.on_same_open_trip(trip_id));

create or replace function public.shift_previous_legs_done(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.trips this_trip
    join public.trips earlier
      on earlier.shift_id = this_trip.shift_id
     and earlier.leg < this_trip.leg
    where this_trip.id = p_trip_id
      and exists (
        select 1 from public.assignments a
        where a.trip_id = earlier.id
          and a.status in ('pending_accept', 'accepted', 'live')
      )
  );
$$;

revoke all on function public.shift_previous_legs_done(uuid) from public, anon;
grant execute on function public.shift_previous_legs_done(uuid) to authenticated;

-- Field RLS cannot read unassigned legs. Past jobs still need the first-leg
-- reference. Definer + row_security off avoids trips-policy recursion.
create or replace function public.shifts_leg_summaries(p_shift_ids uuid[])
returns table (
  shift_id uuid,
  trip_id uuid,
  leg integer,
  job_date date,
  reference text,
  route text
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if p_shift_ids is null or cardinality(p_shift_ids) = 0 then
    return;
  end if;
  return query
  select t.shift_id, t.id, t.leg, t.job_date, t.reference, t.route
  from public.trips t
  where t.shift_id = any (p_shift_ids)
    and (
      public.is_admin()
      or exists (
        select 1
        from public.assignments a
        join public.trips assigned on assigned.id = a.trip_id
        where a.user_id = (select auth.uid())
          and assigned.shift_id = t.shift_id
      )
    )
  order by t.shift_id, t.leg;
end;
$$;

revoke all on function public.shifts_leg_summaries(uuid[]) from public, anon;
grant execute on function public.shifts_leg_summaries(uuid[]) to authenticated;

create or replace function public.trip_is_last_shift_leg(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.trips this_trip
    join public.trips later
      on later.shift_id = this_trip.shift_id
     and later.leg > this_trip.leg
    where this_trip.id = p_trip_id
  );
$$;

revoke all on function public.trip_is_last_shift_leg(uuid) from public, anon, authenticated;

create or replace function public.assignments_field_update_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return NEW;
  end if;
  if OLD.user_id is distinct from auth.uid() and current_setting('rariro.crew_pull', true) is distinct from '1' then
    raise exception 'not allowed';
  end if;
  if NEW.user_id is distinct from OLD.user_id
    or NEW.trip_id is distinct from OLD.trip_id
    or NEW.car_id is distinct from OLD.car_id
    or NEW.trip_role is distinct from OLD.trip_role then
    raise exception 'cannot change assignment details';
  end if;
  if OLD.status is not distinct from NEW.status then
    return NEW;
  end if;
  if OLD.status = 'pending_accept' and NEW.status = 'accepted' then
    if exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and id is distinct from NEW.id
        and status = 'live'
    ) and not exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and status = 'pending_accept'
        and id is distinct from NEW.id
    ) and not exists (
      select 1 from public.assignments
      where user_id = NEW.user_id and status = 'live'
    ) then
      NEW.status := 'live';
      NEW.live_origin := 'crew';
    end if;
    return NEW;
  end if;
  if OLD.status = 'accepted' and NEW.status = 'live' then
    if exists (
      select 1 from public.assignments
      where trip_id = NEW.trip_id
        and status = 'pending_accept'
    ) then
      raise exception 'everyone on this trip must accept before starting';
    end if;
    if exists (
      select 1 from public.assignments
      where user_id = NEW.user_id and status = 'live' and id is distinct from NEW.id
    ) then
      raise exception 'already on a live trip';
    end if;
    if not public.shift_previous_legs_done(NEW.trip_id) then
      raise exception 'complete the previous leg before starting this one';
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

create trigger assignments_pull_same_car_crew
  after update on public.assignments
  for each row execute function public.pull_same_car_crew();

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

create trigger complete_assignments_on_trip_close
  after update of status on public.trips
  for each row execute function public.complete_assignments_on_trip_close();

create policy invoices_staff_select_working on public.invoices
  for select using (
    public.is_admin()
    or (
      owner_id = (select auth.uid())
      and origin = 'staff'
      and status in ('draft', 'in_review', 'returned', 'accepted')
    )
    or (
      owner_id = (select auth.uid())
      and status = 'exported'
    )
  );

create policy invoices_staff_insert_own on public.invoices
  for insert with check (
    public.is_admin()
    or (
      origin = 'staff'
      and owner_id = (select auth.uid())
      and created_by = (select auth.uid())
      and status = 'draft'
    )
  );

create policy invoices_admin_delete_admin_origin on public.invoices
  for delete using (public.is_admin() and origin = 'admin');

create policy invoices_staff_update_own_editable on public.invoices
  for update using (
    public.is_admin()
    or (
      owner_id = (select auth.uid())
      and origin = 'staff'
      and status in ('draft', 'returned')
    )
  )
  with check (
    public.is_admin()
    or (
      owner_id = (select auth.uid())
      and origin = 'staff'
      and status in ('draft', 'returned', 'in_review')
    )
  );

create or replace function public.invoices_field_write_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  rate numeric;
  v_asg record;
  editable constant text[] := array['title', 'no_expenses', 'backlog_dismissed_at', 'updated_at', 'hourly_rate', 'status'];
begin
  if TG_OP = 'UPDATE' and NEW.status = 'returned' and OLD.status is distinct from 'returned' then
    NEW.ready_at := null;
    NEW.ready_hours := null;
    NEW.ready_snapshot := null;
  end if;
  if current_setting('rariro.ensure_draft', true) = '1' then
    select hourly_rate into rate from public.profiles where id = NEW.owner_id;
    NEW.hourly_rate := rate;
    return NEW;
  end if;
  if current_setting('rariro.pair_send', true) = '1' then
    select hourly_rate into rate from public.profiles where id = NEW.owner_id;
    NEW.hourly_rate := rate;
    return NEW;
  end if;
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
    if NEW.ready_at is not null or NEW.files_separately then
      raise exception 'invalid invoice insert';
    end if;
    if NEW.assignment_id is not null then
      select a.user_id, a.trip_id, a.trip_role, c.position, t.leg, t.reference, t.route, t.job_date
        into v_asg
        from public.assignments a
        join public.trip_cars c on c.id = a.car_id
        join public.trips t on t.id = a.trip_id
       where a.id = NEW.assignment_id;
      if v_asg.user_id is distinct from NEW.owner_id then
        raise exception 'not allowed';
      end if;
      NEW.trip_id := v_asg.trip_id;
      NEW.owner_role := v_asg.trip_role;
      NEW.car_position := v_asg.position;
      NEW.trip_leg := v_asg.leg;
      NEW.trip_reference := v_asg.reference;
      NEW.route := v_asg.route;
      NEW.job_date := v_asg.job_date;
    end if;
    NEW.owner_name := coalesce((select full_name from public.profiles where id = NEW.owner_id), NEW.owner_name);
    return NEW;
  end if;
  if OLD.owner_id is distinct from NEW.owner_id
    or OLD.origin is distinct from NEW.origin
    or OLD.assignment_id is distinct from NEW.assignment_id
    or OLD.trip_id is distinct from NEW.trip_id
    or OLD.created_by is distinct from NEW.created_by then
    raise exception 'cannot change invoice ownership';
  end if;
  if OLD.ready_at is distinct from NEW.ready_at
    or OLD.ready_hours is distinct from NEW.ready_hours
    or OLD.ready_snapshot is distinct from NEW.ready_snapshot
    or OLD.files_separately is distinct from NEW.files_separately then
    raise exception 'use Ready, Retract or File separately';
  end if;
  if (to_jsonb(NEW) - editable) is distinct from (to_jsonb(OLD) - editable) then
    raise exception 'only the title and expenses can be changed on this report';
  end if;
  if OLD.ready_at is not null then
    raise exception 'you are ready — retract before editing';
  end if;
  if OLD.status in ('draft', 'returned') and NEW.status = OLD.status then
    return NEW;
  end if;
  if NEW.status = 'in_review' then
    raise exception 'press Ready to send this report — update the app if you do not see it';
  end if;
  raise exception 'invalid invoice update';
end;
$$;

drop trigger if exists invoices_field_write_guard on public.invoices;
create trigger invoices_field_write_guard
  before insert or update on public.invoices
  for each row execute function public.invoices_field_write_guard();

-- Counterpart on an invoice is the other occupying seat in the same car.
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
revoke all on function public.fill_invoice_counterpart() from public, anon, authenticated;

create trigger invoices_fill_counterpart
  before insert on public.invoices
  for each row execute function public.fill_invoice_counterpart();

create policy events_select_via_invoice on public.invoice_events
  for select using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  );
create policy events_write_via_invoice on public.invoice_events
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  );

create policy expenses_select_via_invoice on public.expenses
  for select using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  );
create policy expenses_write_via_invoice on public.expenses
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (
            i.owner_id = (select auth.uid()) and i.origin = 'staff'
            and i.status in ('draft', 'returned') and i.ready_at is null
          )
        )
    )
  );

create policy audit_admin_read on public.audit_log
  for select using (public.is_admin());

create policy audit_insert_authenticated on public.audit_log
  for insert with check (public.is_admin() and actor_id = (select auth.uid()));

insert into storage.buckets (id, name, public)
values ('mileage-photos', 'mileage-photos', false)
on conflict (id) do nothing;

create or replace function public.normalize_transit_label(p_label text)
returns text
language sql
immutable
set search_path = public
as $$
  select replace(replace(coalesce(p_label, ''), 'PuP', 'PUP'), 'DoP', 'DOP');
$$;

create or replace function public.journey_copy_label_family(p_label text)
returns text
language sql
immutable
set search_path = public
as $$
  select case public.normalize_transit_label(p_label)
    when 'UK team on way to location' then 'start'
    when 'UK team arrived PUP' then 'start'
    when 'UK team start task at PUP' then 'start'
    else public.normalize_transit_label(p_label)
  end;
$$;

create or replace function public.transit_labels_for_layout(p_first boolean, p_home boolean)
returns text[]
language sql
immutable
set search_path = public
as $$
  select case
    when coalesce(p_first, true) and coalesce(p_home, true) then array[
      'UK team on way to location',
      'UK team arrived PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team heading back to base',
      'UK team back at base'
    ]
    when coalesce(p_first, true) and not coalesce(p_home, true) then array[
      'UK team on way to location',
      'UK team arrived PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team finish task'
    ]
    when not coalesce(p_first, true) and coalesce(p_home, true) then array[
      'UK team start task at PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team heading back to base',
      'UK team back at base'
    ]
    else array[
      'UK team start task at PUP',
      'UK team on route to DOP',
      'UK team arrived at DOP',
      'UK team finish task'
    ]
  end;
$$;

create or replace function public.copy_journey_to_partner_draft(p_from_invoice uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  src public.invoices%rowtype;
  dst public.invoices%rowtype;
  src_asg public.assignments%rowtype;
  drv_asg public.assignments%rowtype;
  v_layout json;
  v_labels text[];
  i int;
begin
  select * into src from public.invoices where id = p_from_invoice;
  if not found then
    raise exception 'invoice not found';
  end if;
  if src.owner_id is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  if src.owner_role is distinct from 'passenger' then
    raise exception 'only the passenger can copy the journey to the driver';
  end if;
  if src.status not in ('draft', 'returned') then
    raise exception 'your report is locked';
  end if;
  select * into src_asg from public.assignments where id = src.assignment_id;
  select * into drv_asg
  from public.assignments
  where trip_id = src_asg.trip_id
    and car_id = src_asg.car_id
    and trip_role = 'driver'
    and status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  limit 1;
  if drv_asg.id is null then
    raise exception 'no driver on this car';
  end if;
  select * into dst
  from public.invoices
  where assignment_id = drv_asg.id
    and owner_id = drv_asg.user_id
    and status in ('draft', 'returned')
  order by case status when 'returned' then 0 else 1 end, updated_at desc
  limit 1;
  if dst.id is null then
    if exists (
      select 1 from public.invoices
      where assignment_id = drv_asg.id and owner_id = drv_asg.user_id
    ) then
      raise exception 'the driver has already sent their report';
    end if;
    insert into public.invoices (
      origin, status, trip_id, assignment_id, owner_id, owner_role,
      car_position, trip_leg, owner_name, counterpart_id, counterpart_name,
      trip_reference, route, job_date, title, no_expenses, created_by
    )
    select
      'staff',
      'draft',
      t.id,
      drv_asg.id,
      drv_asg.user_id,
      'driver',
      tc.position,
      t.leg,
      drv.full_name,
      src.owner_id,
      src.owner_name,
      t.reference,
      t.route,
      t.job_date,
      src.title,
      false,
      drv_asg.user_id
    from public.trips t
    join public.trip_cars tc on tc.id = drv_asg.car_id
    join public.profiles drv on drv.id = drv_asg.user_id
    where t.id = drv_asg.trip_id
    returning * into dst;
  end if;
  if dst.id is null then
    raise exception 'could not create the driver report';
  end if;
  if dst.status not in ('draft', 'returned') then
    raise exception 'the driver has already sent their report';
  end if;
  if dst.ready_at is not null then
    raise exception 'the driver has already marked their report ready';
  end if;

  v_layout := public.car_transit_layout(drv_asg.trip_id, drv_asg.car_id, drv_asg.user_id);
  v_labels := public.transit_labels_for_layout(
    coalesce((v_layout->>'first_movement')::boolean, true),
    coalesce((v_layout->>'include_home_base')::boolean, true)
  );
  for i in 1..coalesce(array_length(v_labels, 1), 0) loop
    insert into public.invoice_events (invoice_id, sort_order, label)
    select dst.id, i - 1, v_labels[i]
    where not exists (
      select 1
      from public.invoice_events d
      where d.invoice_id = dst.id
        and public.normalize_transit_label(d.label) = public.normalize_transit_label(v_labels[i])
    );
  end loop;

  insert into public.invoice_events (invoice_id, sort_order, label, location, occurred_at, odometer)
  select dst.id, s.sort_order, s.label, s.location, s.occurred_at, s.odometer
  from public.invoice_events s
  where s.invoice_id = src.id
    and not exists (
      select 1
      from public.invoice_events d
      where d.invoice_id = dst.id
        and public.normalize_transit_label(d.label) = public.normalize_transit_label(s.label)
    );

  update public.invoice_events d
  set location = s.location,
      occurred_at = s.occurred_at,
      odometer = s.odometer
  from (
    select distinct on (d2.id)
      d2.id as dest_id,
      s.location,
      s.occurred_at,
      s.odometer
    from public.invoice_events d2
    join public.invoice_events s
      on s.invoice_id = src.id
     and public.journey_copy_label_family(s.label) = public.journey_copy_label_family(d2.label)
    where d2.invoice_id = dst.id
    order by d2.id,
      (public.normalize_transit_label(s.label) = public.normalize_transit_label(d2.label)) desc,
      (s.occurred_at is not null) desc,
      (s.odometer is not null) desc,
      (nullif(btrim(coalesce(s.location, '')), '') is not null) desc,
      s.sort_order
  ) s
  where d.id = s.dest_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.normalize_transit_label(text) from public, anon, authenticated;
revoke all on function public.journey_copy_label_family(text) from public, anon, authenticated;
revoke all on function public.transit_labels_for_layout(boolean, boolean) from public, anon, authenticated;
revoke all on function public.copy_journey_to_partner_draft(uuid) from public, anon;
grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

-- Passenger cannot SELECT the driver’s invoice. This only returns whether copy
-- is still allowed (draft/returned or no driver report yet).
create or replace function public.driver_journey_copy_state(p_from_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  src public.invoices%rowtype;
  src_asg public.assignments%rowtype;
  drv_asg public.assignments%rowtype;
  dst_status text;
  dst_ready timestamptz;
begin
  select * into src from public.invoices where id = p_from_invoice;
  if not found or src.owner_id is distinct from auth.uid() then
    return jsonb_build_object('copyable', false);
  end if;
  if src.owner_role is distinct from 'passenger' then
    return jsonb_build_object('copyable', false);
  end if;
  select * into src_asg from public.assignments where id = src.assignment_id;
  if src_asg.id is null then
    return jsonb_build_object('copyable', false);
  end if;
  select * into drv_asg
  from public.assignments
  where trip_id = src_asg.trip_id
    and car_id = src_asg.car_id
    and trip_role = 'driver'
    and status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  limit 1;
  if drv_asg.id is null then
    return jsonb_build_object('copyable', false);
  end if;
  select i.status, i.ready_at into dst_status, dst_ready
  from public.invoices i
  where i.assignment_id = drv_asg.id
    and i.owner_id = drv_asg.user_id
  order by case i.status when 'returned' then 0 when 'draft' then 1 else 2 end, i.updated_at desc
  limit 1;
  if dst_status is null or (dst_status in ('draft', 'returned') and dst_ready is null) then
    return jsonb_build_object('copyable', true, 'driver_status', dst_status);
  end if;
  return jsonb_build_object('copyable', false, 'driver_status', dst_status, 'driver_ready', dst_ready is not null);
end;
$$;

revoke all on function public.driver_journey_copy_state(uuid) from public, anon;
grant execute on function public.driver_journey_copy_state(uuid) to authenticated;

-- Driver and passenger in one car send together: Ready, Retract, File separately.
create or replace function public.invoice_pair_partner(p_invoice uuid)
returns uuid
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select p.id
  from public.invoices i
  join public.assignments ma on ma.id = i.assignment_id
  join public.assignments pa
    on pa.trip_id = ma.trip_id
   and pa.car_id = ma.car_id
   and pa.id <> ma.id
   and pa.status in ('pending_accept', 'accepted', 'live', 'completed', 'forfeited')
  join public.invoices p
    on p.assignment_id = pa.id
   and p.owner_id = pa.user_id
   and p.origin = 'staff'
   and p.backlog_dismissed_at is null
  where i.id = p_invoice
  order by case p.status when 'returned' then 0 when 'draft' then 1 else 2 end, p.updated_at desc
  limit 1;
$$;

create or replace function public.invoice_pair_lock(p_invoice uuid)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
begin
  select * into me from public.invoices where id = p_invoice;
  if not found or me.owner_id is distinct from auth.uid() or me.origin is distinct from 'staff' then
    raise exception 'not allowed';
  end if;
  v_partner := public.invoice_pair_partner(p_invoice);
  perform 1 from public.invoices
  where id in (p_invoice, v_partner)
  order by id
  for update;
  perform set_config('rariro.pair_send', '1', true);
  return v_partner;
end;
$$;

create or replace function public.invoice_pair_send(p_invoice uuid)
returns void
language sql
security definer
set search_path = public
set row_security = off
as $$
  update public.invoices
  set status = 'in_review',
      ready_at = coalesce(ready_at, now()),
      last_submitted_snapshot = coalesce(ready_snapshot, last_submitted_snapshot)
  where id = p_invoice
    and status in ('draft', 'returned');
$$;

create or replace function public.mark_invoice_ready(p_invoice uuid, p_hours numeric, p_snapshot jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
  them public.invoices%rowtype;
  paired boolean;
  them_ready boolean;
  them_sent boolean;
begin
  v_partner := public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') then
    raise exception 'this report has already been sent';
  end if;
  if me.ready_at is not null then
    raise exception 'you are already ready — retract to make changes';
  end if;
  update public.invoices
  set ready_at = now(), ready_hours = round(p_hours, 2), ready_snapshot = p_snapshot
  where id = p_invoice;

  if v_partner is not null then
    select * into them from public.invoices where id = v_partner;
  end if;
  paired := them.id is not null and not me.files_separately and not them.files_separately;
  if not paired then
    perform public.invoice_pair_send(p_invoice);
    return jsonb_build_object('state', 'sent');
  end if;

  them_ready := them.status in ('draft', 'returned') and them.ready_at is not null;
  them_sent := them.status in ('in_review', 'accepted', 'exported');
  if not them_ready and not them_sent then
    return jsonb_build_object('state', 'waiting');
  end if;
  if them.ready_hours is not null and round(p_hours, 2) is distinct from round(them.ready_hours, 2) then
    raise exception 'your hours (%) don’t match the %’s report (%) — fix your times, or file separately',
      round(p_hours, 2), them.owner_role, round(them.ready_hours, 2);
  end if;
  perform public.invoice_pair_send(p_invoice);
  if them_ready then
    perform public.invoice_pair_send(v_partner);
  end if;
  return jsonb_build_object('state', 'sent');
end;
$$;

create or replace function public.retract_invoice_ready(p_invoice uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  me public.invoices%rowtype;
begin
  perform public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') or me.ready_at is null then
    raise exception 'there is nothing to retract';
  end if;
  update public.invoices
  set ready_at = null, ready_hours = null, ready_snapshot = null
  where id = p_invoice;
  return jsonb_build_object('state', 'draft');
end;
$$;

-- Turning this on releases a partner who was waiting: they send alone.
create or replace function public.set_invoice_files_separately(p_invoice uuid, p_separately boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_partner uuid;
  me public.invoices%rowtype;
  them public.invoices%rowtype;
begin
  v_partner := public.invoice_pair_lock(p_invoice);
  select * into me from public.invoices where id = p_invoice;
  if me.status not in ('draft', 'returned') then
    raise exception 'this report has already been sent';
  end if;
  if me.ready_at is not null then
    raise exception 'you are ready — retract before changing this';
  end if;
  update public.invoices set files_separately = p_separately where id = p_invoice;
  if p_separately and v_partner is not null then
    select * into them from public.invoices where id = v_partner;
    if them.status in ('draft', 'returned') and them.ready_at is not null and not them.files_separately then
      perform public.invoice_pair_send(v_partner);
    end if;
  end if;
  return jsonb_build_object('files_separately', p_separately);
end;
$$;

-- What the phone needs to show the pair (the seat cannot SELECT the partner’s report).
create or replace function public.invoice_pair_state(p_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  me public.invoices%rowtype;
  them public.invoices%rowtype;
  v_partner uuid;
begin
  select * into me from public.invoices where id = p_invoice;
  if not found or me.owner_id is distinct from auth.uid() then
    raise exception 'not allowed';
  end if;
  v_partner := public.invoice_pair_partner(p_invoice);
  if v_partner is null then
    return jsonb_build_object('partner', null);
  end if;
  select * into them from public.invoices where id = v_partner;
  return jsonb_build_object(
    'partner', jsonb_build_object(
      'role', them.owner_role,
      'name', coalesce((select full_name from public.profiles where id = them.owner_id), them.owner_name),
      'status', them.status,
      'ready_at', them.ready_at,
      'files_separately', them.files_separately,
      'hours', them.ready_hours
    )
  );
end;
$$;

revoke all on function public.invoice_pair_partner(uuid) from public, anon, authenticated;
revoke all on function public.invoice_pair_lock(uuid) from public, anon, authenticated;
revoke all on function public.invoice_pair_send(uuid) from public, anon, authenticated;
revoke all on function public.mark_invoice_ready(uuid, numeric, jsonb) from public, anon;
grant execute on function public.mark_invoice_ready(uuid, numeric, jsonb) to authenticated;
revoke all on function public.retract_invoice_ready(uuid) from public, anon;
grant execute on function public.retract_invoice_ready(uuid) to authenticated;
revoke all on function public.set_invoice_files_separately(uuid, boolean) from public, anon;
grant execute on function public.set_invoice_files_separately(uuid, boolean) to authenticated;
revoke all on function public.invoice_pair_state(uuid) from public, anon;
grant execute on function public.invoice_pair_state(uuid) to authenticated;

create policy notices_select_own_or_admin on public.notices
  for select using (user_id = (select auth.uid()) or public.is_admin());
create policy notices_insert_admin on public.notices
  for insert with check (public.is_admin());
create policy notices_update_own on public.notices
  for update using (user_id = (select auth.uid()) or public.is_admin())
  with check (user_id = (select auth.uid()) or public.is_admin());

create or replace function public.notices_owner_update_guard()
returns trigger
language plpgsql
set search_path = public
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

create trigger notices_owner_update_guard
  before update on public.notices
  for each row execute function public.notices_owner_update_guard();

grant select, insert, update on table public.notices to authenticated;

create or replace function public.occupying_crew_on_car_position(p_trip_id uuid, p_position public.car_position)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(u order by u), '{}'::uuid[])
  from (
    select distinct a.user_id as u
    from public.assignments a
    join public.trip_cars c on c.id = a.car_id
    where a.trip_id = p_trip_id
      and c.position = p_position
      and a.status in ('pending_accept', 'accepted', 'live', 'completed')
  ) s;
$$;

create or replace function public.same_occupying_crew(p_a uuid[], p_b uuid[])
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(array_length(p_a, 1), 0) > 0
     and coalesce(array_length(p_a, 1), 0) = coalesce(array_length(p_b, 1), 0)
     and p_a = p_b;
$$;

create or replace function public.user_committed_on_car_position(p_trip_id uuid, p_position public.car_position, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.assignments a
    join public.trip_cars c on c.id = a.car_id
    where a.trip_id = p_trip_id
      and c.position = p_position
      and a.user_id = p_user_id
      and a.status in ('accepted', 'live', 'completed')
  );
$$;

create or replace function public.committed_crew_on_car_position(p_trip_id uuid, p_position public.car_position)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(u order by u), '{}'::uuid[])
  from (
    select distinct a.user_id as u
    from public.assignments a
    join public.trip_cars c on c.id = a.car_id
    where a.trip_id = p_trip_id
      and c.position = p_position
      and a.status in ('accepted', 'live', 'completed')
  ) s;
$$;

create or replace function public.car_transit_layout(p_trip_id uuid, p_car_id uuid, p_user_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_shift uuid;
  v_leg int;
  v_pos public.car_position;
  v_here uuid[];
  v_prev_trip uuid;
  v_next_trip uuid;
  v_prev_leg int;
  v_next_leg int;
  v_from_prev boolean;
  v_onto_next boolean;
begin
  if auth.uid() is null then
    raise exception 'not allowed';
  end if;
  if not public.is_admin() and not exists (
    select 1 from public.assignments a
    where a.trip_id = p_trip_id and a.user_id = auth.uid()
  ) then
    raise exception 'not allowed';
  end if;
  select t.shift_id, t.leg, c.position
    into v_shift, v_leg, v_pos
    from public.trips t
    join public.trip_cars c on c.id = p_car_id and c.trip_id = t.id
   where t.id = p_trip_id;
  if v_pos is null then
    return json_build_object('first_movement', true, 'include_home_base', true);
  end if;
  v_here := public.occupying_crew_on_car_position(p_trip_id, v_pos);
  if v_shift is null then
    return json_build_object('first_movement', true, 'include_home_base', true);
  end if;
  select t.id, t.leg into v_prev_trip, v_prev_leg
    from public.trips t
   where t.shift_id = v_shift and t.leg < v_leg
   order by t.leg desc
   limit 1;
  select t.id, t.leg into v_next_trip, v_next_leg
    from public.trips t
   where t.shift_id = v_shift and t.leg > v_leg
   order by t.leg asc
   limit 1;
  v_from_prev := v_prev_trip is not null and v_prev_leg = v_leg - 1 and (
    public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_prev_trip, 'lead'))
    or public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_prev_trip, 'rear'))
  );
  v_onto_next := v_next_trip is not null and v_next_leg = v_leg + 1 and (
    public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_next_trip, 'lead'))
    or public.same_occupying_crew(v_here, public.committed_crew_on_car_position(v_next_trip, 'rear'))
  );
  return json_build_object(
    'first_movement', not v_from_prev,
    'include_home_base', not v_onto_next,
    'leg', v_leg,
    'last_leg', (select max(t.leg) from public.trips t where t.shift_id = v_shift),
    'next_reference', case when v_next_leg = v_leg + 1 then (select t.reference from public.trips t where t.id = v_next_trip) end,
    'next_route', case when v_next_leg = v_leg + 1 then (select t.route from public.trips t where t.id = v_next_trip) end
  );
end;
$$;

revoke all on function public.occupying_crew_on_car_position(uuid, public.car_position) from public, anon, authenticated;
revoke all on function public.same_occupying_crew(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function public.user_committed_on_car_position(uuid, public.car_position, uuid) from public, anon, authenticated;
revoke all on function public.committed_crew_on_car_position(uuid, public.car_position) from public, anon, authenticated;
revoke all on function public.car_transit_layout(uuid, uuid, uuid) from public, anon;
grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

create or replace function public.ensure_staff_draft_for_assignment(p_assignment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asg public.assignments%rowtype;
  v_trip public.trips%rowtype;
  v_car public.car_position;
  v_name text;
  v_other uuid;
  v_other_name text;
  v_invoice uuid;
  v_layout json;
  v_first boolean;
  v_home boolean;
  v_labels text[];
  i int;
begin
  perform set_config('rariro.ensure_draft', '1', true);
  select * into v_asg from public.assignments where id = p_assignment_id;
  if v_asg.id is null or v_asg.status is distinct from 'live' then
    return null;
  end if;
  select id into v_invoice from public.invoices where assignment_id = p_assignment_id limit 1;
  if v_invoice is not null then
    return v_invoice;
  end if;
  select * into v_trip from public.trips where id = v_asg.trip_id;
  if v_trip.id is null then
    return null;
  end if;
  select position into v_car from public.trip_cars where id = v_asg.car_id;
  select full_name into v_name from public.profiles where id = v_asg.user_id;
  if v_name is null then
    return null;
  end if;
  select a.user_id, p.full_name
    into v_other, v_other_name
    from public.assignments a
    join public.profiles p on p.id = a.user_id
   where a.trip_id = v_asg.trip_id
     and a.car_id = v_asg.car_id
     and a.id is distinct from v_asg.id
     and a.status in ('pending_accept', 'accepted', 'live', 'completed')
   limit 1;
  v_layout := public.car_transit_layout(v_asg.trip_id, v_asg.car_id, v_asg.user_id);
  v_first := coalesce((v_layout->>'first_movement')::boolean, true);
  v_home := coalesce((v_layout->>'include_home_base')::boolean, true);
  insert into public.invoices (
    origin, status, trip_id, assignment_id, owner_id, owner_role, car_position, trip_leg,
    owner_name, counterpart_id, counterpart_name, trip_reference, route, job_date, title,
    no_expenses, created_by
  ) values (
    'staff', 'draft', v_trip.id, v_asg.id, v_asg.user_id, v_asg.trip_role, v_car, v_trip.leg,
    v_name, v_other, v_other_name, v_trip.reference, v_trip.route, v_trip.job_date,
    trim(both ' · ' from concat_ws(' · ',
      case when v_trip.job_date is not null then to_char(v_trip.job_date, 'DD/MM/YYYY') end,
      case when v_trip.leg is not null then 'Leg ' || v_trip.leg::text end,
      v_trip.reference
    )),
    false, v_asg.user_id
  ) returning id into v_invoice;
  if v_first then
    if v_home then
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team finish task'
      ];
    end if;
  else
    if v_home then
      v_labels := array[
        'UK team start task at PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team start task at PUP',
        'UK team on route to DOP',
        'UK team arrived at DOP',
        'UK team finish task'
      ];
    end if;
  end if;
  for i in 1..array_length(v_labels, 1) loop
    insert into public.invoice_events (invoice_id, sort_order, label)
    values (v_invoice, i - 1, v_labels[i]);
  end loop;
  return v_invoice;
end;
$$;

create or replace function public.ensure_staff_draft_on_live()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if OLD.status is distinct from 'live' and NEW.status = 'live' then
    perform public.ensure_staff_draft_for_assignment(NEW.id);
  end if;
  return NEW;
end;
$$;

drop trigger if exists assignments_ensure_staff_draft on public.assignments;
create trigger assignments_ensure_staff_draft
  after update on public.assignments
  for each row execute function public.ensure_staff_draft_on_live();

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.complete_assignments_on_trip_close() from public, anon, authenticated;
revoke all on function public.ensure_staff_draft_on_live() from public, anon, authenticated;
revoke all on function public.pull_same_car_crew() from public, anon, authenticated;
revoke all on function public.ensure_staff_draft_for_assignment(uuid) from public, anon, authenticated;
revoke all on function public.notices_owner_update_guard() from public, anon, authenticated;
revoke all on function public.assignments_field_update_guard() from public, anon, authenticated;
revoke all on function public.profiles_self_update_guard() from public, anon, authenticated;
revoke all on function public.invoices_field_write_guard() from public, anon, authenticated;

-- A shift chains trips as Leg 1, 2, 3… Each leg keeps its own reference, date, and route.
-- Safe to re-run after a failed attempt.

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

alter table public.trips add column if not exists shift_id uuid references public.shifts (id);

alter table public.shifts enable row level security;

drop policy if exists shifts_admin_all on public.shifts;
create policy shifts_admin_all on public.shifts
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists shifts_assigned_read on public.shifts;
create policy shifts_assigned_read on public.shifts
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.trips t
      join public.assignments a on a.trip_id = t.id
      where t.shift_id = shifts.id and a.user_id = auth.uid()
    )
  );

do $$
declare
  r record;
  sid uuid;
begin
  for r in select id, created_by, created_at from public.trips where shift_id is null
  loop
    insert into public.shifts (created_by, created_at) values (r.created_by, r.created_at) returning id into sid;
    update public.trips set shift_id = sid where id = r.id;
  end loop;
end $$;

alter table public.trips alter column shift_id set not null;

create unique index if not exists trips_shift_leg_key on public.trips (shift_id, leg);

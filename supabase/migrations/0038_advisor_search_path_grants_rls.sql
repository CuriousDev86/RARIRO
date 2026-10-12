-- Advisor pass: search_path on remaining functions, stop anonymous RPC on
-- SECURITY DEFINER, keep EXECUTE only where the apps/RLS need it, wrap
-- auth.uid() so RLS does not re-evaluate it per row.
-- Does not merge admin vs field policies (those warnings are expected).

-- 1. search_path (function_search_path_mutable)
alter function public.notices_owner_update_guard() set search_path = public;
alter function public.assignments_field_update_guard() set search_path = public;
alter function public.profiles_self_update_guard() set search_path = public;
alter function public.invoices_field_write_guard() set search_path = public;
alter function public.same_occupying_crew(uuid[], uuid[]) set search_path = public;
alter function public.normalize_transit_label(text) set search_path = public;
alter function public.journey_copy_label_family(text) set search_path = public;
alter function public.transit_labels_for_layout(boolean, boolean) set search_path = public;

-- Old 2-arg layout leftover from 0029 (3-arg is current).
drop function if exists public.car_transit_layout(uuid, uuid);

-- Layout RPC: only the caller (or admin) for a trip they sit on.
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

-- 2. EXECUTE: nobody unsigned; triggers/helpers not on REST; apps keep three RPCs.
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

revoke all on function public.on_same_open_trip(uuid) from public, anon;
grant execute on function public.on_same_open_trip(uuid) to authenticated;

revoke all on function public.car_transit_layout(uuid, uuid, uuid) from public, anon;
grant execute on function public.car_transit_layout(uuid, uuid, uuid) to authenticated;

revoke all on function public.copy_journey_to_partner_draft(uuid) from public, anon;
grant execute on function public.copy_journey_to_partner_draft(uuid) to authenticated;

revoke all on function public.shift_previous_legs_done(uuid) from public, anon;
grant execute on function public.shift_previous_legs_done(uuid) to authenticated;

revoke all on function public.complete_assignments_on_trip_close() from public, anon, authenticated;
revoke all on function public.ensure_staff_draft_on_live() from public, anon, authenticated;
revoke all on function public.fill_invoice_counterpart() from public, anon, authenticated;
revoke all on function public.pull_same_car_crew() from public, anon, authenticated;
revoke all on function public.ensure_staff_draft_for_assignment(uuid) from public, anon, authenticated;
revoke all on function public.occupying_crew_on_car_position(uuid, public.car_position) from public, anon, authenticated;
revoke all on function public.committed_crew_on_car_position(uuid, public.car_position) from public, anon, authenticated;
revoke all on function public.user_committed_on_car_position(uuid, public.car_position, uuid) from public, anon, authenticated;
revoke all on function public.same_occupying_crew(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function public.trip_is_last_shift_leg(uuid) from public, anon, authenticated;
revoke all on function public.normalize_transit_label(text) from public, anon, authenticated;
revoke all on function public.journey_copy_label_family(text) from public, anon, authenticated;
revoke all on function public.transit_labels_for_layout(boolean, boolean) from public, anon, authenticated;
revoke all on function public.notices_owner_update_guard() from public, anon, authenticated;
revoke all on function public.assignments_field_update_guard() from public, anon, authenticated;
revoke all on function public.profiles_self_update_guard() from public, anon, authenticated;
revoke all on function public.invoices_field_write_guard() from public, anon, authenticated;

-- 3. auth.uid() once per query (auth_rls_initplan)
drop policy if exists profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin on public.profiles
  for select using (id = (select auth.uid()) or public.is_admin());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists clients_field_read on public.clients;
create policy clients_field_read on public.clients
  for select using ((select auth.uid()) is not null);

drop policy if exists shifts_assigned_read on public.shifts;
create policy shifts_assigned_read on public.shifts
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.trips t
      join public.assignments a on a.trip_id = t.id
      where t.shift_id = shifts.id and a.user_id = (select auth.uid())
    )
  );

drop policy if exists trips_assigned_read on public.trips;
create policy trips_assigned_read on public.trips
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trips.id and a.user_id = (select auth.uid())
    )
  );

drop policy if exists trip_cars_assigned_read on public.trip_cars;
create policy trip_cars_assigned_read on public.trip_cars
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.assignments a
      where a.trip_id = trip_cars.trip_id and a.user_id = (select auth.uid())
    )
  );

drop policy if exists assignments_self_read on public.assignments;
create policy assignments_self_read on public.assignments
  for select using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists assignments_self_accept on public.assignments;
create policy assignments_self_accept on public.assignments
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists invoices_staff_select_working on public.invoices;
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

drop policy if exists invoices_staff_insert_own on public.invoices;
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

drop policy if exists invoices_staff_update_own_editable on public.invoices;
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

drop policy if exists events_via_invoice on public.invoice_events;
create policy events_via_invoice on public.invoice_events
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
        )
    )
  );

drop policy if exists expenses_via_invoice on public.expenses;
create policy expenses_via_invoice on public.expenses
  for all using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
          or (i.owner_id = (select auth.uid()) and i.status in ('in_review', 'accepted', 'exported'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_id
        and (
          public.is_admin()
          or (i.owner_id = (select auth.uid()) and i.origin = 'staff' and i.status in ('draft', 'returned'))
        )
    )
  );

drop policy if exists audit_insert_authenticated on public.audit_log;
create policy audit_insert_authenticated on public.audit_log
  for insert with check ((select auth.uid()) is not null);

drop policy if exists notices_select_own_or_admin on public.notices;
create policy notices_select_own_or_admin on public.notices
  for select using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists notices_update_own on public.notices;
create policy notices_update_own on public.notices
  for update using (user_id = (select auth.uid()) or public.is_admin())
  with check (user_id = (select auth.uid()) or public.is_admin());

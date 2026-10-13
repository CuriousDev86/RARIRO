-- Field users can only SELECT trips they sit on. Past jobs still need every
-- leg on that shift so the heading can use the first-leg reference.
-- SECURITY DEFINER with row_security off — do not add a trips RLS policy that
-- reads trips (that recursed; see 0037).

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

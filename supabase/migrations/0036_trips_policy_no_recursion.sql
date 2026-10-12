-- LANGUAGE sql helpers are inlined into RLS, so assigned_to_shift(trips)
-- re-entered the trips policy and Postgres raised infinite recursion
-- (admin invoice list included). plpgsql + row_security off stops that.

create or replace function public.assigned_to_shift(p_shift_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if p_shift_id is null then
    return false;
  end if;
  return exists (
    select 1
    from public.trips t
    join public.assignments a on a.trip_id = t.id
    where t.shift_id = p_shift_id
      and a.user_id = auth.uid()
  );
end;
$$;

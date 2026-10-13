-- Passenger cannot SELECT the driver’s invoice. Used to grey out copy-to-driver
-- when the driver has already sent their report.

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
  select i.status into dst_status
  from public.invoices i
  where i.assignment_id = drv_asg.id
    and i.owner_id = drv_asg.user_id
  order by case i.status when 'returned' then 0 when 'draft' then 1 else 2 end, i.updated_at desc
  limit 1;
  if dst_status is null or dst_status in ('draft', 'returned') then
    return jsonb_build_object('copyable', true, 'driver_status', dst_status);
  end if;
  return jsonb_build_object('copyable', false, 'driver_status', dst_status);
end;
$$;

revoke all on function public.driver_journey_copy_state(uuid) from public, anon;
grant execute on function public.driver_journey_copy_state(uuid) to authenticated;

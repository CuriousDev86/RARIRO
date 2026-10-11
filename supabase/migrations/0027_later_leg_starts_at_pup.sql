-- Leg 2+ reports start at PuP (already on site). Leg 1 still starts on the way to location.

create or replace function public.ensure_staff_draft_for_assignment(p_assignment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asg public.assignments%rowtype;
  v_trip public.trips%rowtype;
  v_invoice uuid;
  v_name text;
  v_other uuid;
  v_other_name text;
  v_car public.car_position;
  v_last boolean;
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
  v_last := coalesce(public.trip_is_last_shift_leg(v_asg.trip_id), true);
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
  if v_trip.leg <= 1 then
    if v_last then
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PuP',
        'UK team on route to DoP',
        'UK team arrived at DoP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team on way to location',
        'UK team arrived PuP',
        'UK team on route to DoP',
        'UK team arrived at DoP',
        'UK team finish task'
      ];
    end if;
  else
    if v_last then
      v_labels := array[
        'UK team start task at PuP',
        'UK team on route to DoP',
        'UK team arrived at DoP',
        'UK team heading back to base',
        'UK team back at base'
      ];
    else
      v_labels := array[
        'UK team start task at PuP',
        'UK team on route to DoP',
        'UK team arrived at DoP',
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

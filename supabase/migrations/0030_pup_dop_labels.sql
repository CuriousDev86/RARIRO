-- Show PUP / DOP on transit reports (was PuP / DoP).

update public.invoice_events
set label = replace(replace(label, 'PuP', 'PUP'), 'DoP', 'DOP')
where label like '%PuP%'
   or label like '%DoP%';

-- Fresh test slate: all jobs, invoices, clients, and field logins.
-- Keeps every admin Auth user + profile (including the first seeded admin).
-- Does not change schema, RLS, or migrations.
--
-- Before you run this: Authentication → Users → your admin → set a new
-- password (the repo never stored one). Confirm you can sign in on local web.
-- SQL editor → Run once. Not a migration. Do not run 0001_init.sql.

delete from public.notices;
delete from public.audit_log;
delete from public.invoices;
delete from public.assignments;
delete from public.trip_cars;
delete from public.trips;
delete from public.shifts;
delete from public.clients;

delete from auth.users
where id in (
  select id from public.profiles where account_role = 'field'
);

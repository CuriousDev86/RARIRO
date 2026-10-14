-- Manual wipe: trips, invoices, exports, and related ops rows.
-- Does not touch People, logins, or clients.
-- Run in the SQL editor when you want a clean test slate. Not a migration.

delete from public.notices;
delete from public.audit_log;
delete from public.invoices;
delete from public.assignments;
delete from public.trip_cars;
delete from public.trips;
delete from public.shifts;
delete from storage.objects where bucket_id = 'mileage-photos';

-- What a report looked like when admin printed it (names, times, expenses, rate,
-- bank details). Reprints of an exported report use this, never live data.
-- Field users cannot change it: the field write guard only allows title,
-- no-expenses and dismiss.
alter table public.invoices add column if not exists printed_snapshot jsonb;

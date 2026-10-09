-- New enum values must be committed before any later SQL uses them.
-- Run this file, wait for success, then run 0004 in a separate query.

alter type public.assignment_status add value if not exists 'live';
alter type public.assignment_status add value if not exists 'forfeited';

-- Run this alone and wait for success, then run 0008.
alter type public.assignment_status add value if not exists 'completed';

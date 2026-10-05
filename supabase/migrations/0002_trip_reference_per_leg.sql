-- Same customer/INTL reference may be used on more than one leg.
-- Unique pair is (reference, leg), e.g. INTL-408 leg 1 and INTL-408 leg 2.

alter table public.trips drop constraint if exists trips_reference_key;
alter table public.trips add constraint trips_reference_leg_key unique (reference, leg);

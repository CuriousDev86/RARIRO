# RARIRO OPS

Invoicing for security transit teams. **One company per install** (separate Supabase project and deploy per customer). Same codebase: **Expo** (iOS + Android) for field users, **Next.js** for admins.

There is **no public sign-up**. An admin creates every account.

## If you are new here

Product behaviour is encoded in `packages/domain` and proven by Vitest. Do not re-implement those rules in UI. If a screen disagrees with the domain package, the domain package wins — fix the screen.

| You want to… | Open |
| --- | --- |
| Understand accounts vs driver/passenger | `packages/domain/src/roles.ts` |
| Understand trips, cars, accept, close | `packages/domain/src/trip.ts` |
| Understand PII (contact, personal car, bank) | `packages/domain/src/profile.ts` |
| Understand transit reports / invoices | `packages/domain/src/invoice.ts` |
| Understand who may submit, return, export | `packages/domain/src/rules.ts` |
| Change the database or RLS | `supabase/migrations/` |
| Admin: people, trips, invoice review | `apps/web` |
| Field: accept trip, file report | `apps/mobile` |

```
apps/mobile          Field app (Expo Router)
apps/web             Admin web (Next.js App Router)
packages/domain      Shared types + rules (the spec)
supabase/migrations  Postgres, RLS, storage bucket
```

## How work flows

1. Admin signs in on the web → **People** (create field users) → **Trips** (reference + leg, 1–2 cars, driver and passenger per car).
2. Field user signs in on the phone → **Accept** (any number of assignments) → **Start** one trip (Live). The accepted person in the same car is pulled Live with them (unless they are already Live on another job). The transit report is created when they start. Only one Live trip at a time; they **forfeit** to drop a live trip. Admin **Retract** works on seats that are not live.
3. Admin **Invoices**: accept or return with a reason. Close the trip only after **every** assigned person has accepted; that completes any Live seats and is what stays as Past jobs. **Delete this trip** removes it from every account, including Live, and does not keep it on Past jobs.
4. Admin **Exports** accepted staff invoices as PDF (print / save). That marks them exported. Field trip history shows the Exported badge. Return and export also write an in-app notice (and email if Resend is configured). Pay block and mileage photos later.

Trip uniqueness is **(reference, leg)** so the same customer/INTL number can be reused on later legs. Creating a trip is all-or-nothing: a failed create is deleted so it cannot block that pair. Incomplete leftovers are purged before a retry.

## Product rules (locked)

- **Accounts:** `admin` or `field`. Field logins are never promoted.
- **Trip role:** driver or passenger is per assignment, not an account type.
- **Cars:** 1 or 2. Two cars = Lead + Rear. One car = Rear only. Each car has a driver and a passenger.
- **Live trips:** a person cannot sit on two open trips at once.
- **Invoices:** each accepted assignment files their own. Expenses or explicit “no expenses”. Returned invoices cannot be resubmitted unchanged.
- **Admin invoices:** created in a field user’s name; force-export only (no staff review).
- **PII:** owner and admins only. Other field users never see bank/car/phone. Job vehicle on a trip is not the personal car on the profile.

## Run locally

```bash
npm install
npm test
```

Create a Supabase project, then:

1. SQL editor: run `supabase/migrations/0001_init.sql`
2. SQL editor: run `0002`, then `0003`, then `0004` as **separate** Run clicks (Postgres must commit new enum values before they are used). Then run `0005`, `0006`, then `0007` and `0008` as separate clicks, then `0009` (same-car crew), then `0010` (invoice title, copy to driver, dismiss), then `0011` (fill car partner on invoices), then `0012` (notices when a report is returned or exported), then `0013` (everyone on the trip must accept before Live), then `0014` (hourly rate on People, used for time pay on invoices), then `0015` (field users cannot skip review or set their own rate), then `0016` (admin can change a field user’s name and email), then `0017` (admin can actually save those fields and hourly rate on People), then `0018` (admin can delete admin-created invoices), then `0019` (shifts: chain trips as Leg 1, 2, 3…), then `0020` (Start/Complete apply to the whole trip, both cars), then `0021` (next leg cannot Start until the previous leg is completed), then `0022` (home-base events only on the last leg of a shift), then `0023` (going Live always creates that person’s transit report draft), then `0024` (Close as history completes every Live seat), then `0025` (a fully dropped previous leg does not block Start on the next), then `0026` (overnight legs end with Finish task; last leg goes back to base), then `0027` (Leg 2+ starts at PuP, not on the way to location), then `0028` (copy passenger times onto the driver by event name). Required if `0001` was applied before those files existed.
3. Authentication → Providers → Email: **disable new user sign-ups**
4. Authentication → Users: add the first admin (email + password)
5. SQL editor: edit and run `supabase/seed_first_admin.sql` with that user's UUID
6. Copy keys into env files:

```bash
cp .env.example apps/web/.env.local
cp .env.example apps/mobile/.env
```

Fill `NEXT_PUBLIC_SUPABASE_*` and `EXPO_PUBLIC_SUPABASE_*`. Put `SUPABASE_SERVICE_ROLE_KEY` **only** in `apps/web/.env.local` (creates Auth users; never in the mobile app).

```bash
npm run web      # admin at http://localhost:3000
npm run mobile   # Expo (iOS / Android)
```

## Git

Work on a feature branch, not `main`. Keep domain/schema, admin web, and mobile in separate commits when they can stand alone. Do not commit `.env` files or the service role key.

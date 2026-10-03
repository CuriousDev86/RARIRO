# RARIRO OPS

Field invoicing for security transit teams. One company per install. iOS and Android for drivers and passengers; web for admins.

This is the first scaffold. Screens are shells. Locked product rules live in `packages/domain` and are covered by tests — that package is the source of truth for the test suite.

## Product rules (locked)

- **Name:** RARIRO OPS
- **Roles:** admin, driver, passenger. Field accounts are never promoted to admin. Only an admin can create any account, including another admin.
- **No sign up.** Login only. Admin sets the first password. Optional “change password” on first login; change later in Settings.
- **Each driver and passenger files their own invoices**, any number, at any time.
- **Owner is always listed first** on the invoice (then the other crew member).
- **Expenses** are required for both roles, or they must explicitly choose “no expenses”.
- **Driver** also records mileage per event; mileage **photos** (camera or gallery) are a follow-on slice, already modelled.
- **Staff path:** submit complete invoice → In review → Accepted or Returned (email with reasons). Returned cannot be resubmitted unchanged. Accepted is locked. Admin **standard-exports** after Accepted.
- **Admin path:** create an invoice in a named driver/passenger’s name (fields may be missing) → **force-export only**. Staff invoices are never force-exported.
- **Field users never see admin-created invoices** until they are force-exported, and then only in **their own export history**. History is exported work only (not merely accepted).

Each customer (your employer, later their client) gets a **separate** Supabase project and deploy of this same repo.

## Repo

```
apps/mobile     Expo (iOS + Android)
apps/web        Next.js admin
packages/domain Shared types and rules (tested)
supabase/       Schema, RLS, mileage photo bucket
```

## Run

```bash
npm install
npm test
```

Create a Supabase project, run `supabase/migrations/0001_init.sql`, copy `.env.example` into `apps/web/.env.local` and `apps/mobile/.env`. Seed the first admin in the Supabase dashboard (Auth user + `profiles` row with `role = admin`). There is no public registration.

```bash
npm run web      # admin at http://localhost:3000
npm run mobile   # Expo
```

Google Sheets export, mileage camera capture, and live review actions are next slices on top of this core.

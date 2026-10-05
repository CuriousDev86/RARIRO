-- After you create the first Auth user in the Supabase dashboard, paste their UUID here.
-- Authentication → Users → Add user (email + password) → copy the user id.
-- Then run this in the SQL editor. There is no public sign-up.

insert into public.profiles (id, account_role, full_name, email, password_change_suggested)
values (
  '00000000-0000-0000-0000-000000000000', -- replace with Auth user UUID
  'admin',
  'First Admin',
  'admin@example.com',
  true
);

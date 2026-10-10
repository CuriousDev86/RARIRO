-- Admin may delete invoices they created (origin admin). Field-filed reports cannot be deleted.

drop policy if exists invoices_admin_delete_admin_origin on public.invoices;
create policy invoices_admin_delete_admin_origin on public.invoices
  for delete using (public.is_admin() and origin = 'admin');

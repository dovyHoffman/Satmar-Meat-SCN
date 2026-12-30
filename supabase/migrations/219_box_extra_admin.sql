-- b1003 (owner, Dec 30): Admins can change the manual extra boxes on the dashboard (app_settings key box_extra), like the owner.
drop policy if exists p_app_settings_bx_ins on app_settings;
drop policy if exists p_app_settings_bx_upd on app_settings;
create policy p_app_settings_bx_ins on app_settings for insert to authenticated
  with check (key = 'box_extra' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')));
create policy p_app_settings_bx_upd on app_settings for update to authenticated
  using (key = 'box_extra' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')))
  with check (key = 'box_extra' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_bx_%';

-- b823 (owner): the "Box settings (test)" on the New list · next week card is one shared test for everyone (key nx_test).
-- Everyone signed in reads it; everyone except managers (who do not see the button) can save or reset it. Real Box settings are not touched.
drop policy if exists p_app_settings_nx_sel on app_settings;
drop policy if exists p_app_settings_nx_ins on app_settings;
drop policy if exists p_app_settings_nx_upd on app_settings;
create policy p_app_settings_nx_sel on app_settings for select to authenticated using (key = 'nx_test');
create policy p_app_settings_nx_ins on app_settings for insert to authenticated
  with check (key = 'nx_test' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'));
create policy p_app_settings_nx_upd on app_settings for update to authenticated
  using (key = 'nx_test' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'))
  with check (key = 'nx_test' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_nx_%';

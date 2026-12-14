-- b796 (owner): the Agencies pop-up is editable by the owner and by Admins. Everyone signed in can read it.
drop policy if exists p_app_settings_agi_sel on app_settings;
drop policy if exists p_app_settings_agi_ins on app_settings;
drop policy if exists p_app_settings_agi_upd on app_settings;
create policy p_app_settings_agi_sel on app_settings for select to authenticated using (key = 'agency_info');
create policy p_app_settings_agi_ins on app_settings for insert to authenticated
  with check (key = 'agency_info' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
create policy p_app_settings_agi_upd on app_settings for update to authenticated
  using (key = 'agency_info' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)))
  with check (key = 'agency_info' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_agi_%';

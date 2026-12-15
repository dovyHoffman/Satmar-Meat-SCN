-- b814 (owner): kitchen cost per box per week (app_settings "kitchen_cost"). Everyone signed in reads it; the owner and Admins write it.
drop policy if exists p_app_settings_kc_sel on app_settings;
drop policy if exists p_app_settings_kc_ins on app_settings;
drop policy if exists p_app_settings_kc_upd on app_settings;
create policy p_app_settings_kc_sel on app_settings for select to authenticated using (key = 'kitchen_cost');
create policy p_app_settings_kc_ins on app_settings for insert to authenticated
  with check (key = 'kitchen_cost' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
create policy p_app_settings_kc_upd on app_settings for update to authenticated
  using (key = 'kitchen_cost' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)))
  with check (key = 'kitchen_cost' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_kc_%';

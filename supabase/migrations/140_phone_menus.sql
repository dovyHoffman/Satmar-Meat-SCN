-- Phone menus (Supper / Shabbos / Raw texts) on the Menu page: everyone with the Menu page reads; owner, admin and manager save.
drop policy if exists p_app_settings_pm_sel on app_settings;
drop policy if exists p_app_settings_pm_ins on app_settings;
drop policy if exists p_app_settings_pm_upd on app_settings;
create policy p_app_settings_pm_sel on app_settings for select to authenticated
  using (key = 'phone_menus' and (app_is_owner() or app_has_page('menu')));
create policy p_app_settings_pm_ins on app_settings for insert to authenticated
  with check (key = 'phone_menus' and (app_is_owner() or (app_has_page('menu') and exists (select 1 from profiles p where p.id = auth.uid() and p.role::text in ('admin','manager') and p.active))));
create policy p_app_settings_pm_upd on app_settings for update to authenticated
  using (key = 'phone_menus' and (app_is_owner() or (app_has_page('menu') and exists (select 1 from profiles p where p.id = auth.uid() and p.role::text in ('admin','manager') and p.active))))
  with check (key = 'phone_menus' and (app_is_owner() or (app_has_page('menu') and exists (select 1 from profiles p where p.id = auth.uid() and p.role::text in ('admin','manager') and p.active))));
select 'ok' as r;

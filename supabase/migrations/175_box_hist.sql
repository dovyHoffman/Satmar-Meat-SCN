-- b802 (owner): box counts of weeks that are over, from the delivery files really sent (app_settings "box_hist").
-- Everyone signed in reads it; the owner and Admins write it (the site builds a week once, when it is over).
drop policy if exists p_app_settings_bh_sel on app_settings;
drop policy if exists p_app_settings_bh_ins on app_settings;
drop policy if exists p_app_settings_bh_upd on app_settings;
create policy p_app_settings_bh_sel on app_settings for select to authenticated using (key = 'box_hist');
create policy p_app_settings_bh_ins on app_settings for insert to authenticated
  with check (key = 'box_hist' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
create policy p_app_settings_bh_upd on app_settings for update to authenticated
  using (key = 'box_hist' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)))
  with check (key = 'box_hist' and (app_is_owner() or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_bh_%';

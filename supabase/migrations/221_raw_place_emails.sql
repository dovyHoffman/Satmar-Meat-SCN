-- b1006 (owner, Dec 30): Settings > Raw places: the email of each place (823 Kitchen, 823 Store, 82 Kitchen, 82 Store, 25 Waverly).
-- app_settings key raw_place_emails = {"823 Kitchen":"a@x.com, b@y.com", ...}. Owner and Admin read and change it.
drop policy if exists p_app_settings_rpe_sel on app_settings;
drop policy if exists p_app_settings_rpe_ins on app_settings;
drop policy if exists p_app_settings_rpe_upd on app_settings;
create policy p_app_settings_rpe_sel on app_settings for select to authenticated using (key = 'raw_place_emails');
create policy p_app_settings_rpe_ins on app_settings for insert to authenticated
  with check (key = 'raw_place_emails' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')));
create policy p_app_settings_rpe_upd on app_settings for update to authenticated
  using (key = 'raw_place_emails' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')))
  with check (key = 'raw_place_emails' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role in ('owner','admin')));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_rpe_%';

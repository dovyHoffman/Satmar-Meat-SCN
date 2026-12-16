-- b839 (owner): Changes > Driver notes: which driver notes were fixed / updated (app_settings key dn_done = {order_id:{by,at}}).
-- Everyone signed in reads it; everyone except managers can mark.
drop policy if exists p_app_settings_dn_sel on app_settings;
drop policy if exists p_app_settings_dn_ins on app_settings;
drop policy if exists p_app_settings_dn_upd on app_settings;
create policy p_app_settings_dn_sel on app_settings for select to authenticated using (key = 'dn_done');
create policy p_app_settings_dn_ins on app_settings for insert to authenticated
  with check (key = 'dn_done' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'));
create policy p_app_settings_dn_upd on app_settings for update to authenticated
  using (key = 'dn_done' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'))
  with check (key = 'dn_done' and exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role <> 'manager'));
select count(*)::text as r from pg_policies where tablename='app_settings' and policyname like 'p_app_settings_dn_%';

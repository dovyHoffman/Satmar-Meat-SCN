-- Raw / Meat menu "Approve": anyone who has the Raw, Meat or Menu page can approve (save the box menus and the approvals).
drop policy if exists p_menus_mgr_ins on menus;
drop policy if exists p_menus_mgr_upd on menus;
drop policy if exists p_menus_mgr_sel on menus;
create policy p_menus_mgr_sel on menus for select to authenticated
  using (app_is_owner() or app_has_page('menu') or app_has_page('raw') or app_has_page('meat'));
create policy p_menus_mgr_ins on menus for insert to authenticated
  with check (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu'));
create policy p_menus_mgr_upd on menus for update to authenticated
  using (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu'))
  with check (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu'));
drop policy if exists p_app_settings_ma_sel on app_settings;
drop policy if exists p_app_settings_ma_ins on app_settings;
drop policy if exists p_app_settings_ma_upd on app_settings;
create policy p_app_settings_ma_sel on app_settings for select to authenticated
  using (key = 'menu_approvals' and (app_is_owner() or app_has_page('menu') or app_has_page('raw') or app_has_page('meat')));
create policy p_app_settings_ma_ins on app_settings for insert to authenticated
  with check (key = 'menu_approvals' and (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu')));
create policy p_app_settings_ma_upd on app_settings for update to authenticated
  using (key = 'menu_approvals' and (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu')))
  with check (key = 'menu_approvals' and (app_is_owner() or app_has_page('raw') or app_has_page('meat') or app_has_page('menu')));
select 'ok' as r;

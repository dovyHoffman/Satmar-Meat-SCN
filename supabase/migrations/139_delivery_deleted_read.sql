-- Previous deliveries: the owner can delete a sent list (kept, hidden, reversible). Everyone on the Delivery page must see the same list.
drop policy if exists p_app_settings_dd_sel on app_settings;
create policy p_app_settings_dd_sel on app_settings for select to authenticated
  using (key = 'delivery_deleted' and (app_is_owner() or app_has_page('delivery') or app_has_page('delivery_prev')));
select 'ok' as r;

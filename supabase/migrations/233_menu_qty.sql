-- b1062 (owner, Dec 31): the Menu print shows the quantity per box to every Menu user; this gives them only item name + quantity
-- of the last menu weeks (no vendor, price or box counts), so users without the Raw page can print too.
create or replace function menu_qty() returns table(week_id bigint, name text, qty jsonb)
language sql security definer set search_path=public stable as $$
  select i.week_id, i.name, i.qty from raw_week_items i
  where i.week_id in (select id from raw_weeks where coalesce(status,'')<>'deleted' order by id desc limit 4)
    and (app_is_owner() or app_has_page('menu') or app_has_page('raw') or app_has_page('meat') or app_has_page('kitchen') or app_has_page('processing'))
$$;
revoke all on function menu_qty() from public;
grant execute on function menu_qty() to authenticated;
notify pgrst, 'reload schema';
select 'ok'::text as r;

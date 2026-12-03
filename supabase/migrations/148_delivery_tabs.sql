-- b686: Previous deliveries first loads only this short list (one line per confirmed file); the rows of a file load when you open it.
create or replace function delivery_tabs(p_days integer) returns table(batch text, ds date[], n bigint, at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (app_is_owner() or app_has_page('delivery') or app_has_page('delivery_prev')) then raise exception 'not allowed'; end if;
  return query select d.batch, array_agg(distinct d.delivery_date order by d.delivery_date), count(*)::bigint, min(d.created_at)
    from delivery_sends d where d.delivery_date >= current_date - p_days and d.line is not null group by d.batch;
end $$;
grant execute on function delivery_tabs(integer) to authenticated;

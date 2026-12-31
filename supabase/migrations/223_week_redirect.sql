-- b1020 (owner, Dec 30): items saved into a removed week (status 'deleted', for example from a page left open) go to the live week with the same date.
create or replace function raw_items_to_live_week() returns trigger language plpgsql as $$
declare d date; s text; w bigint;
begin
  select week_date, status into d, s from raw_weeks where id = new.week_id;
  if s = 'deleted' then
    select id into w from raw_weeks where week_date = d and coalesce(status,'') <> 'deleted' order by id limit 1;
    if w is not null then new.week_id := w; end if;
  end if;
  return new;
end $$;
drop trigger if exists t_raw_items_live_week on raw_week_items;
create trigger t_raw_items_live_week before insert or update of week_id on raw_week_items for each row execute function raw_items_to_live_week();
drop trigger if exists t_raw_counts_live_week on raw_week_counts;
create trigger t_raw_counts_live_week before insert on raw_week_counts for each row execute function raw_items_to_live_week();
select count(*)::text as r from pg_trigger where tgname in ('t_raw_items_live_week','t_raw_counts_live_week');

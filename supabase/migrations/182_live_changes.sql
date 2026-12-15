-- b820 (owner): screens update by themselves every minute with only what changed.
-- deliveries.changed_at moves only when something you can see changes (POD, driver, time, photos, customer), not when the hourly sync
-- re-reads an order that did not change; so the check never pulls the whole week again.
alter table deliveries add column if not exists changed_at timestamptz not null default now();
create or replace function deliveries_changed_at() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.changed_at := now(); return new; end if;
  if (new.delivered_at, new.receipt_url, new.photo_urls, new.photo_paths, new.driver, new.customer_id, new.week_label, new.snap)
     is distinct from (old.delivered_at, old.receipt_url, old.photo_urls, old.photo_paths, old.driver, old.customer_id, old.week_label, old.snap)
  then new.changed_at := now(); else new.changed_at := old.changed_at; end if;
  return new;
end $$;
drop trigger if exists t_deliveries_changed_at on deliveries;
create trigger t_deliveries_changed_at before insert or update on deliveries for each row execute function deliveries_changed_at();
create index if not exists deliveries_changed_at_idx on deliveries (changed_at);
create index if not exists customers_updated_at_idx on customers (updated_at);
select 'ok' as r;

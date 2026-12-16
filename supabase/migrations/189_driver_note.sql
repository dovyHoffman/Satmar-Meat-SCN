-- b836 (owner): the driver's note from Scanovator (driver_notes), shown on the card only when there is one.
alter table deliveries add column if not exists driver_note text;
create or replace function deliveries_changed_at() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.changed_at := now(); return new; end if;
  if (new.delivered_at, new.receipt_url, new.photo_urls, new.photo_paths, new.driver, new.customer_id, new.week_label, new.snap, new.driver_note)
     is distinct from (old.delivered_at, old.receipt_url, old.photo_urls, old.photo_paths, old.driver, old.customer_id, old.week_label, old.snap, old.driver_note)
  then new.changed_at := now(); else new.changed_at := old.changed_at; end if;
  return new;
end $$;
select 'ok' as r;

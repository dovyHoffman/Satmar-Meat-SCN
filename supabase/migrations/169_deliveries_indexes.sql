-- b777: faster deliveries reads (by date for the site's open, by customer for a card, undelivered by sync time). No data changes.
create index if not exists deliveries_delivered_at_idx on deliveries (delivered_at desc, order_id);
create index if not exists deliveries_customer_idx on deliveries (customer_id, delivered_at desc);
create index if not exists deliveries_undelivered_idx on deliveries (synced_at) where delivered_at is null;
select json_build_object('rows',(select count(*) from deliveries),'size',pg_size_pretty(pg_total_relation_size('deliveries'))) as r;

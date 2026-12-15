-- read-only check (b820): how many rows a one-minute check would read
select json_build_object(
 'deliv_total',(select count(*) from deliveries),
 'deliv_changed_since_182',(select count(*) from deliveries where changed_at > (select min(changed_at) from deliveries) + interval '1 second'),
 'deliv_changed_last_hour',(select count(*) from deliveries where changed_at > now()-interval '1 hour'),
 'cust_changed_last_hour',(select count(*) from customers where updated_at > now()-interval '1 hour'),
 'cust_trigger',(select count(*) from pg_trigger where tgrelid='customers'::regclass and not tgisinternal and tgname ilike '%updated%'),
 'deliv_trigger',(select count(*) from pg_trigger where tgrelid='deliveries'::regclass and tgname='t_deliveries_changed_at')
) as r;

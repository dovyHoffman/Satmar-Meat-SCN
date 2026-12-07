-- MN_12_09 tab was saved with delivery date 2026-01-08 by mistake; the owner asked to correct it to 2026-12-09.
update delivery_sends
   set delivery_date = '2026-12-09',
       line = jsonb_set(line::jsonb, '{Delivery_at}', '"12/9/2026"')
 where batch = 'mxdff4cjwarz' and delivery_date = '2026-01-08';
select 'ok' as r;

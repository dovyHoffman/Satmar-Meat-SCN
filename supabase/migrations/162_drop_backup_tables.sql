-- Owner OK (Dec 10): delete the 6 old November backup tables (bk_20261116*, bk_20261124*). The site never used them.
drop table if exists public.bk_20261116b_invoices, public.bk_20261116_deliveries, public.bk_20261116_deliveries_nov15,
  public.bk_20261116_invoices, public.bk_20261116_payments, public.bk_20261124_billing_snap_1121;
select json_agg(c.relname) as r from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'bk\_%';

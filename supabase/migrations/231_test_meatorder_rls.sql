-- read-only test (everything rolled back): an "Enter orders only" user can add an open order but cannot change an invoice
begin;
create temp table t_res(k text, v text) on commit drop;
grant all on t_res to authenticated;
do $$ declare u uuid; begin
  select id into u from profiles where active and role<>'owner' limit 1;
  update profiles set pages = array['meatorder'] where id=u;
  perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text, true);
end $$;
set local role authenticated;
insert into t_res select 'accounts_visible', count(*)::text from meat_accounts;
with x as (insert into meat_invoices(account_id,status,lines,total,source,note) values (1,'order','[]',0,'office','TEST-RLS') returning id) insert into t_res select 'can_insert_order', count(*)::text from x;
with x as (update meat_invoices set note=note where status='sent' and not voided returning id) insert into t_res select 'sent_rows_changed', count(*)::text from x;
with x as (update meat_accounts set name=name returning id) insert into t_res select 'accounts_changed', count(*)::text from x;
reset role;
select * from t_res;
rollback;

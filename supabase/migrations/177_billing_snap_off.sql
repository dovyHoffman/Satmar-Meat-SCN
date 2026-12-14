-- b810 (owner): billing lines are never deleted. The Not active button marks the customer's lines of this week "off";
-- billing, the weekly totals and Past weeks skip off lines. Turning the customer on again sets them back on.
alter table billing_snap add column if not exists off boolean not null default false;
drop policy if exists p_billing_snap_del on billing_snap;
create or replace function act_weeks(since date default (current_date - 120))
returns table(week date, agency text, fam bigint, ppl bigint, mppl bigint)
language sql stable security invoker set search_path = public as $$
  select s.week, s.agency::text, count(*)::bigint,
         coalesce(sum(coalesce(s.hh,0)),0)::bigint,
         coalesce(sum(case when coalesce(s.base::text,'') <> 'box' then coalesce(s.hh,0) else 0 end),0)::bigint
    from billing_snap s where s.week >= since and not s.off group by s.week, s.agency;
$$;
create or replace function cust_snap(p_agency text, p_ref text)
returns table(week date, base text, food text, hh numeric)
language sql stable security definer set search_path = public as $$
  select s.week, s.base::text, s.food::text, s.hh::numeric from billing_snap s
   where (app_is_owner() or app_has_page('billing') or app_has_page('customers'))
     and s.agency::text = p_agency and s.agency_ref = p_ref and not s.off
   order by s.week;
$$;
select count(*)::text as r from information_schema.columns where table_name='billing_snap' and column_name='off';

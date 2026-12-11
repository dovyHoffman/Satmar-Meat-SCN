-- b776 (owner): the customer card's Past weeks must look the same for every user as for the admin.
-- The card reads the saved weekly lists (billing_snap), which only owner/billing may read. This function returns ONLY
-- one customer's saved weeks (week, type, menu, household) to anyone with Customers access. No money columns.
create or replace function cust_snap(p_agency text, p_ref text)
returns table(week date, base text, food text, hh numeric)
language sql stable security definer set search_path = public as $$
  select s.week, s.base::text, s.food::text, s.hh::numeric from billing_snap s
   where (app_is_owner() or app_has_page('billing') or app_has_page('customers'))
     and s.agency::text = p_agency and s.agency_ref = p_ref
   order by s.week;
$$;
revoke all on function cust_snap(text, text) from public;
grant execute on function cust_snap(text, text) to authenticated;
select 'ok' as r;

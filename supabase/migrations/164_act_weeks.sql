-- b774: Dashboard "Weekly activity" reads each past week's saved list (billing_snap) as small totals per week and company,
-- instead of falling back to billing totals (which left UJO out for Nov 14 and Nov 21). Same access as billing_snap (security invoker).
create or replace function act_weeks(since date default (current_date - 120))
returns table(week date, agency text, fam bigint, ppl bigint, mppl bigint)
language sql stable security invoker set search_path = public as $$
  select s.week, s.agency::text, count(*)::bigint,
         coalesce(sum(coalesce(s.hh,0)),0)::bigint,
         coalesce(sum(case when coalesce(s.base::text,'') <> 'box' then coalesce(s.hh,0) else 0 end),0)::bigint
    from billing_snap s where s.week >= since group by s.week, s.agency;
$$;
grant execute on function act_weeks(date) to authenticated;
select json_agg(x) as r from (select week, sum(fam) fam from act_weeks() group by week order by week) x;

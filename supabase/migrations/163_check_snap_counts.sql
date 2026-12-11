-- read-only check (counts only): saved week lists per week and company, for the Dashboard weekly activity
select json_agg(x order by x.week, x.agency) as r from (
  select week::text as week, agency, count(*) as n from billing_snap where week >= '2026-10-01' group by week, agency) x;

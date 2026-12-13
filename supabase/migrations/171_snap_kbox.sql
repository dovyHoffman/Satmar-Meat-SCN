-- b789 (owner, Dec 12): UJO K boxes (box count from UJO's weekly file) must be kept in each week's saved billing list,
-- so billing splits each UJO family into meals (household minus K) and K boxes at the Box price. Fills week 12/5 from the customers.
alter table billing_snap add column if not exists kbox integer not null default 0;
update billing_snap s set kbox = c.box_cnt
  from customers c
 where s.week = '2026-12-05' and s.agency::text = 'UJO' and c.agency::text = s.agency::text and c.agency_ref = s.agency_ref and coalesce(c.box_cnt,0) > 0;
select json_build_object('households', count(*) filter (where kbox>0), 'boxes', coalesce(sum(kbox),0)) as r
  from billing_snap where week = '2026-12-05' and agency::text = 'UJO';

-- read-only (counts only): UJO week 12/5 saved billing list vs the customers' K box counts
with s as (select s.base::text base, s.hh, coalesce(c.box_cnt,0) k from billing_snap s
             left join customers c on c.agency::text = s.agency::text and c.agency_ref = s.agency_ref
            where s.week = '2026-12-05' and s.agency::text = 'UJO')
select json_build_object(
  'by_base', (select json_agg(json_build_object('base',base,'lines',n,'people',p,'with_k',wk,'k_boxes',kb)) from
               (select base, count(*) n, sum(hh) p, count(*) filter (where k>0) wk, sum(k) kb from s group by base) x),
  'all_people', (select sum(hh) from s),
  'k_households', (select count(*) from s where k>0), 'k_boxes', (select sum(k) from s where k>0),
  'box_lines_hh', (select json_agg(json_build_object('hh',hh,'k',k,'n',n)) from (select hh,k,count(*) n from s where base='box' group by hh,k order by hh,k) y)
) as r;

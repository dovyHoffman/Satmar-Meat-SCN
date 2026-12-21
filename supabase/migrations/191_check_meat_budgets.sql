-- read-only check: meat box budgets (box types and the newest meat weeks)
select json_build_object(
 'types',(select json_agg(json_build_object('c',code,'b',budget,'k',kind)) from raw_box_types where code in ('S','M','L','Sc','Mc','Lc')),
 'weeks',(select json_agg(x) from (select week_id,code,budget from raw_week_counts where code in ('S','M','L','Sc','Mc','Lc') and budget is not null order by week_id desc limit 18) x)
) as r;

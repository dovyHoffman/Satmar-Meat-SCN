-- read-only: what was saved around 3:14 pm NY today (table, key, who); no customer data
select json_agg(x) as r from (select to_char(at at time zone 'America/New_York','HH24:MI:SS') t, user_name u, action a, table_name tb, row_id k
 from audit_log where at between '2026-12-15 20:05:00+00' and '2026-12-15 20:30:00+00' and table_name<>'customers' order by at) x;

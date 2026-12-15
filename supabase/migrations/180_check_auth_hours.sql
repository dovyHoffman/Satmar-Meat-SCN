-- read-only check (counts only, no emails): auth events per hour (New York time) since yesterday afternoon
select coalesce(json_agg(json_build_object('h',h,'a',a,'n',n) order by h,a),'[]')::text as r from (
  select to_char(created_at at time zone 'America/New_York','MM-DD HH24') h, payload->>'action' a, count(*) n
    from auth.audit_log_entries where created_at > now() - interval '24 hours' group by 1,2) q;

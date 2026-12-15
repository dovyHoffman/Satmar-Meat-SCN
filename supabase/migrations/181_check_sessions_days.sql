-- read-only check (counts only): sign-in sessions per day they were created, and the last time each day's sessions were used
select coalesce(json_agg(json_build_object('d',d,'n',n,'last_used',lu) order by d),'[]')::text as r from (
  select to_char(created_at at time zone 'America/New_York','MM-DD') d, count(*) n, to_char(max(coalesce(refreshed_at::timestamptz,updated_at)) at time zone 'America/New_York','MM-DD HH24:MI') lu
    from auth.sessions group by 1) q;

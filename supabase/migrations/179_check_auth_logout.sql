-- read-only check (counts only, no emails): sign-in / sign-out / token events since yesterday, per hour (New York time)
select coalesce(json_agg(x order by x->>'h'),'[]')::text as r from (
  select json_build_object('h', to_char(created_at at time zone 'America/New_York','MM-DD HH24'), 'a', payload->>'action', 'n', count(*)) as x
    from auth.audit_log_entries where created_at > now() - interval '30 hours'
   group by to_char(created_at at time zone 'America/New_York','MM-DD HH24'), payload->>'action') q;
select json_build_object('sessions_total',(select count(*) from auth.sessions),'sessions_made_today',(select count(*) from auth.sessions where created_at > date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York'),'refresh_revoked_30h',(select count(*) from auth.refresh_tokens where revoked and updated_at > now()-interval '30 hours'),'oldest_session',(select min(created_at) from auth.sessions),'sessions_not_after',(select count(*) from auth.sessions where not_after is not null))::text as r;

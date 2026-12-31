-- Live calls email alerts (owner, Dec 31): every minute in office hours the database asks the phone-live function to check queues 168 and 189.
create extension if not exists pg_net;
create extension if not exists pg_cron;
insert into private_keys (name, value, updated_by) values ('phone_cron', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'system') on conflict (name) do nothing;
create or replace function phone_alert_tick() returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c jsonb; h jsonb; k text; t timestamp := now() at time zone 'America/New_York';
begin
  select value::jsonb into c from private_keys where name = 'asternic_cfg';
  if c is null or coalesce((c->>'on')::boolean, true) = false or c->'al' is null or coalesce((c->'al'->>'on')::boolean, false) = false then return; end if;
  h := c->'al'->'hours'->(extract(dow from t)::int::text);
  if h is null or jsonb_typeof(h) <> 'array' or to_char(t, 'HH24:MI') < h->>0 or to_char(t, 'HH24:MI') >= h->>1 then return; end if;
  select value into k from private_keys where name = 'phone_cron';
  perform net.http_post(url := 'https://znszotxuhkxgbszhyqcp.supabase.co/functions/v1/phone-live', headers := jsonb_build_object('content-type', 'application/json', 'x-phone-cron', k), body := '{}'::jsonb, timeout_milliseconds := 50000);
end $$;
revoke all on function phone_alert_tick() from public, anon, authenticated;
select cron.schedule('phone-alerts', '* * * * *', 'select public.phone_alert_tick()');
select cron.schedule('cron-log-cleanup', '17 7 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
select jobname, schedule, active from cron.job;

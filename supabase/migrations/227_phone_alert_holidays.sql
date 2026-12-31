-- Live calls alerts: holidays can have other hours (like Friday, like Sunday, or their own), so the database only checks the widest hours of all; the function knows the exact day.
create or replace function phone_alert_tick() returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c jsonb; a jsonb; lo text; hi text; k text; t timestamp := now() at time zone 'America/New_York';
begin
  select value::jsonb into c from private_keys where name = 'asternic_cfg'; a := c->'al';
  if a is null or coalesce((c->>'on')::boolean, true) = false or coalesce((a->>'on')::boolean, false) = false then return; end if;
  if jsonb_typeof(a->'hours'->(extract(dow from t)::int::text)) is distinct from 'array' then return; end if;
  select min(v->>0), max(v->>1) into lo, hi from (select value v from jsonb_each(a->'hours') union all select value from jsonb_each(coalesce(a->'hol', '{}'::jsonb))) x where jsonb_typeof(v) = 'array';
  if to_char(t, 'HH24:MI') < lo or to_char(t, 'HH24:MI') >= hi then return; end if;
  select value into k from private_keys where name = 'phone_cron';
  perform net.http_post(url := 'https://znszotxuhkxgbszhyqcp.supabase.co/functions/v1/phone-live', headers := jsonb_build_object('content-type', 'application/json', 'x-phone-cron', k), body := '{}'::jsonb, timeout_milliseconds := 50000);
end $$;
revoke all on function phone_alert_tick() from public, anon, authenticated;
select phone_alert_tick(); select 'ok' as done;

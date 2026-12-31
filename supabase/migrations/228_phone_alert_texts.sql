-- Live calls alerts: texts can be on while the email is off, and each person can have own hours. The database checks the widest hours; the function knows the exact rules. Never on Shabbos.
create or replace function phone_alert_tick() returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c jsonb; a jsonb; x jsonb; lo text; hi text; k text; t timestamp := now() at time zone 'America/New_York';
begin
  if extract(dow from t) = 6 then return; end if;
  select value::jsonb into c from private_keys where name = 'asternic_cfg'; a := c->'al'; x := case when jsonb_typeof(c->'tx') = 'array' then c->'tx' else '[]'::jsonb end;
  if a is null or coalesce((c->>'on')::boolean, true) = false then return; end if;
  if not coalesce((a->>'on')::boolean, false) and not exists (select 1 from jsonb_array_elements(x) p where (p->>'on')::boolean) then return; end if;
  select min(v->>0), max(v->>1) into lo, hi from (
    select value v from jsonb_each(a->'hours') union all select value from jsonb_each(coalesce(a->'hol', '{}'::jsonb))
    union all select h.value from jsonb_array_elements(x) p, lateral jsonb_each(case when jsonb_typeof(p->'hours') = 'object' then p->'hours' else '{}'::jsonb end) h) y where jsonb_typeof(v) = 'array';
  if lo is null or to_char(t, 'HH24:MI') < lo or to_char(t, 'HH24:MI') >= hi then return; end if;
  select value into k from private_keys where name = 'phone_cron';
  perform net.http_post(url := 'https://znszotxuhkxgbszhyqcp.supabase.co/functions/v1/phone-live', headers := jsonb_build_object('content-type', 'application/json', 'x-phone-cron', k), body := '{}'::jsonb, timeout_milliseconds := 50000);
end $$;
revoke all on function phone_alert_tick() from public, anon, authenticated;
select phone_alert_tick(); select 'ok' as done;

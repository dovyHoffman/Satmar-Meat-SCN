-- b794: SMS AI agent (Dataphone). Customers text questions and next-week changes; the AI calls the edge function sms-agent.
-- All tables are server-only (RLS on, no policies) except sms_ai_log, which the owner and admins can read on the Texts page.
create table if not exists sms_ai_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  action text not null,
  phone text,
  customer_id uuid,
  ok boolean not null default true,
  result text,
  detail jsonb
);
create index if not exists sms_ai_log_at on sms_ai_log (at desc);
alter table sms_ai_log enable row level security;
revoke all on sms_ai_log from anon;
drop policy if exists p_sms_ai_log_read on sms_ai_log;
create policy p_sms_ai_log_read on sms_ai_log for select to authenticated
  using (exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role::text in ('owner','admin')));

create table if not exists sms_tokens (
  token text primary key,
  customer_id uuid not null,
  method text not null,
  phone text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table sms_tokens enable row level security;
revoke all on sms_tokens from anon, authenticated;

create table if not exists sms_codes (
  id bigserial primary key,
  customer_id uuid not null,
  phone text not null,
  code_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used boolean not null default false
);
alter table sms_codes enable row level security;
revoke all on sms_codes from anon, authenticated;

create table if not exists sms_tries (
  id bigserial primary key,
  phone text not null,
  at timestamptz not null default now(),
  ok boolean not null
);
create index if not exists sms_tries_phone on sms_tries (phone, at desc);
alter table sms_tries enable row level security;
revoke all on sms_tries from anon, authenticated;

alter table change_requests alter column requested_by drop not null;

-- The office approves a held change (phone / cell / address changed by text after a code or security questions).
create or replace function sms_approve(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles p where p.id = auth.uid() and p.active and p.role::text in ('owner','admin')) then raise exception 'owner or admin only'; end if;
  update change_requests set payload = (payload - 'hold') || jsonb_build_object('approved_by', (select name from profiles where id = auth.uid()))
   where id = p_id and status = 'pending';
end $$;
grant execute on function sms_approve(uuid) to authenticated;

create or replace function apply_change_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r change_requests%rowtype; pl jsonb; ny timestamp := (now() at time zone 'America/New_York'); dow int; h int; wk date; c customers%rowtype; tm jsonb; sd int; sh int; ch int; fxon boolean; t int;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  dow := extract(dow from ny)::int; h := extract(hour from ny)::int;
  select value into tm from app_settings where key = 'timings';
  sd := coalesce((tm->'fx'->>'sd')::int, 5); sh := coalesce((tm->'fx'->>'sh')::int, 12); ch := coalesce((tm->'cut'->>'h')::int, 19); fxon := coalesce((tm->'fx'->>'on')::boolean, true);
  t := (case when dow = 0 then 7 else dow end) * 24 + h;
  if not (fxon and t >= sd * 24 + sh and t < 168 + ch) then raise exception 'outside the allowed window for applying changes right away (see Settings > Timings)'; end if;
  select * into r from change_requests where id = p_id and status = 'pending';
  if not found then raise exception 'this change is not pending'; end if;
  pl := r.payload;
  if coalesce(pl->>'hold','') in ('1','true') then raise exception 'this change from a text message needs the office to approve it first'; end if;
  select * into c from customers where id = r.customer_id;
  if not found then raise exception 'customer not found'; end if;
  if pl ? 'food' and coalesce(pl->>'food','') <> '' then
    wk := date_trunc('week', ny)::date - 2;
    if not exists (select 1 from billing_snap where week = wk) then raise exception 'no_snapshot'; end if;
  end if;
  update customers set
    phone = case when coalesce(pl->>'phone','') <> '' then pl->>'phone' else phone end,
    cell = case when coalesce(pl->>'cell','') <> '' then pl->>'cell' else cell end,
    notes_labels = case when coalesce(pl->>'notes','') <> '' then pl->>'notes' else notes_labels end,
    note2 = case when coalesce(pl->>'note2','') <> '' then pl->>'note2' else note2 end,
    no_sms = case when pl ? 'nosms' and pl->>'nosms' is not null then (pl->>'nosms') in ('1','true') else no_sms end,
    no_sms_cell = case when pl ? 'nosmsc' and pl->>'nosmsc' is not null then (pl->>'nosmsc') in ('1','true') else no_sms_cell end,
    area = case when coalesce(pl->>'area','') <> '' then (case lower(replace(pl->>'area','/','_')) when 'lee' then 'lee' when 'monsey' then 'monsey' when 'monroe' then 'monroe' when 'monsey_monroe' then 'monsey_monroe' when 'bedford' then 'bedford' when 'bp' then 'bp' else 'lee' end)::area_t else area end,
    street = case when pl ? 'a' then pl->'a'->>'st' else street end,
    city = case when pl ? 'a' then pl->'a'->>'city' else city end,
    state = case when pl ? 'a' then pl->'a'->>'state' else state end,
    zip = case when pl ? 'a' then pl->'a'->>'zip' else zip end,
    apt = case when pl ? 'a' then coalesce(pl->>'apt','') else apt end,
    middleton = case when pl->>'food' = 'mid' then true when coalesce(pl->>'food','') <> '' and middleton then false else middleton end,
    food = case when coalesce(pl->>'food','') not in ('','mid') then (pl->>'food')::food_t else food end,
    raw_pick = case when coalesce(pl->>'food','') not in ('','mid') then coalesce(nullif(pl->>'base',''), base::text) = 'box' and (pl->>'food') in ('raw','rawnb') and coalesce(pl->>'pick','') in ('1','true') else raw_pick end,
    base = case when coalesce(pl->>'food','') not in ('','mid') then coalesce(nullif(pl->>'base',''), base::text)::base_t else base end
  where id = r.customer_id;
  update change_requests set status = 'applied' where id = p_id;
end $$;
grant execute on function apply_change_request(uuid) to authenticated;

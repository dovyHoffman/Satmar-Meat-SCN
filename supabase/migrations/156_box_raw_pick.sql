-- b763: a Box customer can pick Raw / Raw - No Beef. While he is Box it is calculated exactly like Box / Box - No Beef
-- (same food value raw/rawnb); raw_pick only remembers that he asked for Raw. When the agency's list switches him to Meals
-- he keeps Raw (or Raw - No Beef) right away instead of the Meals default. Meals customers: nothing changes.
alter table customers add column if not exists raw_pick boolean not null default false;

create or replace function apply_list_draft(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  if not app_is_owner() then raise exception 'owner only'; end if;
  update customers c set
    name = coalesce(nullif(x.name,''), c.name),
    hh = coalesce(x.hh, c.hh),
    enh = coalesce(x.enh, c.enh),
    base = coalesce(nullif(x.base,''), c.base::text)::base_t,
    food = coalesce(nullif(x.food,''),
             case when nullif(x.base,'') = 'box' and c.base::text <> 'box' and c.food::text not in ('raw','rawnb') then 'raw'
                  when nullif(x.base,'') = 'meals' and c.base::text = 'box' and c.food::text in ('raw','rawnb') and c.raw_pick then c.food::text
                  when nullif(x.base,'') = 'meals' and c.base::text = 'box' and c.food::text in ('raw','rawnb') then 'meals'
                  else c.food::text end)::food_t,
    raw_pick = case when nullif(x.base,'') = 'box' and c.base::text <> 'box' then c.food::text in ('raw','rawnb')
                    when nullif(x.base,'') = 'meals' and c.base::text = 'box' then false else c.raw_pick end,
    active = case when coalesce(x."on",false) then true else c.active end,
    phone = case when coalesce(x.phone,'')<>'' and (coalesce(c.phone,'')='' or length(regexp_replace(c.phone,'\D','','g')) < 10) then x.phone else c.phone end,
    cell = case when coalesce(x.cell,'')<>'' and (coalesce(c.cell,'')='' or regexp_replace(c.cell,'\D','','g') = regexp_replace(coalesce(c.phone,''),'\D','','g')) then x.cell else c.cell end,
    notes_labels = case when coalesce(c.notes_labels,'')='' then coalesce(x.nl,'') else c.notes_labels end,
    note2 = case when coalesce(c.note2,'')='' then coalesce(x.n2,'') else c.note2 end,
    notes = case when coalesce(c.notes,'')='' then coalesce(x.nt,'') else c.notes end,
    box_since = case when x.bx is not null and x.bx is distinct from c.box_cnt then now() else c.box_since end,
    box_cnt = coalesce(x.bx, c.box_cnt)
  from jsonb_to_recordset(p) as x(agency text, ref text, off boolean, "on" boolean, name text, hh int, enh int, base text, food text, phone text, cell text, nl text, n2 text, nt text, bx int)
  where coalesce(x.off,false) = false
    and c.agency = x.agency and c.id_norm = lower(regexp_replace(x.ref,'[\s\-]+','','g'));
  get diagnostics n = row_count;
  update customers c set active = false
  from jsonb_to_recordset(p) as x(agency text, ref text, off boolean)
  where coalesce(x.off,false) = true and c.active
    and c.agency = x.agency and c.id_norm = lower(regexp_replace(x.ref,'[\s\-]+','','g'));
  get diagnostics m = row_count;
  return n + m;
end $$;
grant execute on function apply_list_draft(jsonb) to authenticated;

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
select 'ok' as r;

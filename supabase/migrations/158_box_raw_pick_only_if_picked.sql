-- b765 (owner): a Box customer switched to Meals by the agency keeps Raw / Raw - No Beef ONLY if Raw was picked for him (raw_pick);
-- with no pick he gets the Meals default, as before 157. (Same function as 156.)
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
select 'ok' as r;

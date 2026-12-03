-- b690 (UJO): the "Boxes" column of the UJO list. Meals (column J / 21) and Boxes (K) are ONE household on the customer list,
-- but billed separately: the meals at the meal price, the K boxes at the Box price (not the household table).
alter table customers add column if not exists box_cnt integer not null default 0;
alter table customers add column if not exists box_since timestamptz;   -- the split only applies to deliveries from this moment on (older weeks keep their billing)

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
                  when nullif(x.base,'') = 'meals' and c.base::text = 'box' and c.food::text in ('raw','rawnb') then 'meals'
                  else c.food::text end)::food_t,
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

-- billing rows: the box count of the customer, only for deliveries after box_since
create or replace function billing_rows_win(since timestamptz, until timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when (select app_has_page('billing') or app_is_owner()) then coalesce((
    select jsonb_agg(to_jsonb(t) order by t.delivered_at desc, t.order_id) from (
      select d.order_id, d.delivered_at, c.agency, c.agency_ref, c.name,
             coalesce(nullif(d.snap->>'base',''), c.base::text) as base,
             coalesce(nullif(d.snap->>'food',''), c.food::text) as food,
             coalesce(round(nullif(d.snap->>'hh','')::numeric)::int, c.hh) as hh,
             coalesce(round(nullif(d.snap->>'boxes','')::numeric)::int, 0) as boxes,
             coalesce(d.snap->>'letters','') as letters, d.receipt_url, d.photo_urls,
             case when c.box_since is not null and d.delivered_at >= c.box_since then c.box_cnt else 0 end as box_cnt
      from deliveries d join customers c on c.id = d.customer_id
      where d.delivered_at is not null and d.delivered_at >= since and (until is null or d.delivered_at < until)) t
  ), '[]'::jsonb) else '[]'::jsonb end
$$;
grant execute on function billing_rows_win(timestamptz, timestamptz) to authenticated;

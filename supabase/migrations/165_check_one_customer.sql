-- read-only check for one LH customer the owner asked about (matched by md5 of the name, so no name is stored here).
-- Shows only: id, active, agency, created/updated times, who changed active and when, which saved weeks he is in,
-- and whether this week's new-list draft holds his ID. No names, phones or addresses are printed.
with c as (
  select id, active, agency::text, agency_ref, created_at, updated_at from customers
   where md5(lower(trim(regexp_replace(name, '\s+', ' ', 'g')))) in ('2c62427f6bc1a605fc1037b5f4ef9768','80be7bef167971742c9ff994e89ff965','009c7591dbd364fb42d77833238382e1')
)
select json_build_object(
  'cust', (select json_agg(json_build_object('id', id, 'active', active, 'agency', agency, 'created', created_at, 'updated', updated_at)) from c),
  'active_changes', (select json_agg(json_build_object('at', a.at, 'by', a.user_name, 'from', a.old->>'active', 'to', a.new->>'active') order by a.at)
                       from audit_log a join c on a.row_id = c.id::text where a.table_name = 'customers' and coalesce(a.old->>'active','') <> coalesce(a.new->>'active','')),
  'last_changes', (select json_agg(x) from (select a.at, a.user_name as by, a.action from audit_log a join c on a.row_id = c.id::text where a.table_name='customers' order by a.at desc limit 6) x),
  'snap_weeks', (select json_agg(distinct s.week order by s.week) from billing_snap s join c on s.agency_ref = c.agency_ref and s.agency::text = c.agency),
  'in_draft', (select json_agg(json_build_object('key', k.key, 'has_id', position(c.agency_ref in k.value::text) > 0)) from app_settings k, c where k.key like 'list_draft%')
) as r;

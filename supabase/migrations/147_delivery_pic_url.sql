-- b685: Previous deliveries saves the POD picture links once on each delivery row (so the page stops matching them again every time).
-- pic_url: null = not looked up yet; empty list = looked up, no picture yet. Additive only: nothing is deleted or changed.
alter table delivery_sends add column if not exists pic_url text[];

-- Writing links must not fill History with one line per delivery: the audit trigger now fires only when a real field changes.
drop trigger if exists audit_delivery_sends on delivery_sends;
create trigger audit_delivery_sends after insert on delivery_sends for each row execute function audit_row();
drop trigger if exists audit_delivery_sends_upd on delivery_sends;
create trigger audit_delivery_sends_upd after update on delivery_sends for each row
  when (old.letters is distinct from new.letters or old.batch is distinct from new.batch or old.delivery_date is distinct from new.delivery_date or old.customer_id is distinct from new.customer_id)
  execute function audit_row();

-- p = [{"id":123,"u":["https://..."]}, ...]; only the pic_url column is written, only for people who can open the Delivery pages.
create or replace function set_send_pics(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0;
begin
  if auth.uid() is null or not (app_is_owner() or app_has_page('delivery') or app_has_page('delivery_prev')) then raise exception 'not allowed'; end if;
  with x as (select (e->>'id')::bigint as id, coalesce(array(select jsonb_array_elements_text(e->'u')), '{}'::text[]) as u from jsonb_array_elements(p) e)
  update delivery_sends d set pic_url = x.u from x where d.id = x.id;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function set_send_pics(jsonb) to authenticated;

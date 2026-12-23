-- b877: Meat Billing "Shipping" page: the person who packs and weighs sees open orders, types box weights, and processes
-- (full / part deliveries, back orders, cancel the rest). He gets his own page access "shipping".
-- New: account delivery address (if different from billing), and the list of deliveries made on an order.
alter table meat_accounts add column if not exists ship_addr text not null default '';
alter table meat_invoices add column if not exists ship jsonb not null default '[]';      -- deliveries: [{n, at, by}]
alter table meat_invoices add column if not exists parent_id bigint references meat_invoices(id); -- back order: the order it came from

-- Shipping can read accounts, products, special prices and orders, and save orders/invoices. Not payments.
do $$ declare t text; begin
  foreach t in array array['meat_accounts','meat_products','meat_prices','meat_invoices'] loop
    execute format('drop policy if exists p_%s_r on %I', t, t);
    execute format('create policy p_%s_r on %I for select using (app_has_page(''meatbill'') or app_has_page(''shipping''))', t, t);
  end loop;
end $$;
drop policy if exists p_meat_invoices_i on meat_invoices;
create policy p_meat_invoices_i on meat_invoices for insert with check (app_has_page('meatbill') or app_has_page('shipping'));
drop policy if exists p_meat_invoices_u on meat_invoices;
create policy p_meat_invoices_u on meat_invoices for update using (app_has_page('meatbill') or app_has_page('shipping')) with check (app_has_page('meatbill') or app_has_page('shipping'));

create or replace function meat_next_inv_no() returns text
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if not (app_has_page('meatbill') or app_has_page('shipping')) then raise exception 'not allowed'; end if;
  update app_settings set value = jsonb_build_object('n', (value->>'n')::bigint + 1), updated_at = now()
   where key = 'invoice_last' and (value->>'n') ~ '^[0-9]+$'
   returning (value->>'n')::bigint into n;
  if n is null then raise exception 'Set the last QuickBooks invoice number first (Billing > Settings > Invoice numbers).'; end if;
  return n::text;
end $$;
grant execute on function meat_next_inv_no() to authenticated;
notify pgrst, 'reload schema';

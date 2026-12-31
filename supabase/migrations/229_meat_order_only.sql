-- b1046: page "meatorder" = Meat Billing, enter orders only. Reads accounts, products, prices, orders, payments
-- (payments only for the credit-limit check); can add and change OPEN orders only (status 'order').
do $$ declare t text; begin
  foreach t in array array['meat_accounts','meat_products','meat_prices','meat_invoices'] loop
    execute format('drop policy if exists p_%s_r on %I', t, t);
    execute format('create policy p_%s_r on %I for select using (app_has_page(''meatbill'') or app_has_page(''shipping'') or app_has_page(''meatorder''))', t, t);
  end loop;
end $$;
drop policy if exists p_meat_payments_r on meat_payments;
create policy p_meat_payments_r on meat_payments for select using (app_has_page('meatbill') or app_has_page('shipping') or app_has_page('meatorder'));
drop policy if exists p_meat_invoices_i on meat_invoices;
create policy p_meat_invoices_i on meat_invoices for insert with check (app_has_page('meatbill') or app_has_page('shipping') or (app_has_page('meatorder') and status='order'));
drop policy if exists p_meat_invoices_u on meat_invoices;
create policy p_meat_invoices_u on meat_invoices for update
  using (app_has_page('meatbill') or app_has_page('shipping') or (app_has_page('meatorder') and status='order' and ship='[]'::jsonb))
  with check (app_has_page('meatbill') or app_has_page('shipping') or (app_has_page('meatorder') and status='order'));
select polname, pg_get_expr(polqual, polrelid) from pg_policy where polrelid='meat_invoices'::regclass;

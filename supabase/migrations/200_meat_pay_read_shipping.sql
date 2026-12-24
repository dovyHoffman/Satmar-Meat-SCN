-- b918: invoices sent from Shipping show the account balance, so Shipping may READ payments (no insert/update)
drop policy if exists p_meat_payments_r on meat_payments;
create policy p_meat_payments_r on meat_payments for select using (app_has_page('meatbill') or app_has_page('shipping'));
notify pgrst, 'reload schema';
select count(*) as payments from meat_payments;

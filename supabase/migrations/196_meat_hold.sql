-- b881: an order with a code-2 misc item (price not known yet) is finished but waits for the price before the invoice is made.
alter table meat_invoices drop constraint if exists meat_invoices_status_check;
alter table meat_invoices add constraint meat_invoices_status_check check (status in ('order','hold','sent'));
alter table meat_invoices add column if not exists held_at timestamptz;
alter table meat_invoices add column if not exists hold_mail jsonb not null default '{}';
notify pgrst, 'reload schema';
select count(*) as invoices from meat_invoices;

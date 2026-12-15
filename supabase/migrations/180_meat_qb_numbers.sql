-- Meat Billing: invoices brought in from QuickBooks can repeat a number (QuickBooks allowed it, e.g. #69552 twice).
-- New invoices made on the site still must be unique.
drop index if exists meat_invoices_no;
create unique index if not exists meat_invoices_no on meat_invoices (inv_no) where inv_no <> '' and source <> 'qb';

-- b996: one-time customers, credit limits, pay-first orders
alter table meat_accounts add column if not exists one_time boolean not null default false;
alter table meat_accounts add column if not exists lim_days integer;      -- null = no limit, 0 = locked, n = max days an invoice may stay open
alter table meat_accounts add column if not exists lim_amt numeric(12,2); -- null = no limit
alter table meat_invoices add column if not exists pay_first boolean not null default false;
notify pgrst, 'reload schema';

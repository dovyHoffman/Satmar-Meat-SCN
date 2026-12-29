-- b983: products can be deleted (hidden) when old invoices still use them
alter table meat_products add column if not exists deleted boolean not null default false;
notify pgrst, 'reload schema';

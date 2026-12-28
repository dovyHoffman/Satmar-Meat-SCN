-- b965: an order can carry its own delivery address (one-time Ship to). Empty = the account's address.
alter table meat_invoices add column if not exists ship_to text;
notify pgrst, 'reload schema';

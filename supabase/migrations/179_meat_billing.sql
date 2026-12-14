-- Meat Billing: accounts (meat customers), products ($ per LB), special prices per account,
-- orders/invoices with their lines, payments applied to invoices, and an email log.
-- Access: the "meatbill" page (owner always). Nothing is ever deleted: things are turned off or voided. Every change goes to History.
create table if not exists meat_accounts (
  id bigserial primary key,
  name text not null,
  addr text not null default '',
  apt text not null default '',
  phone text not null default '',
  sms_phone text not null default '',
  email text not null default '',
  cc text not null default '',
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists meat_products (
  id bigserial primary key,
  code text not null,
  name text not null,
  price_lb numeric(10,2),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists meat_products_code on meat_products (lower(code));
create table if not exists meat_prices (
  account_id bigint not null references meat_accounts(id),
  product_id bigint not null references meat_products(id),
  price_lb numeric(10,2),                 -- null = no special price (uses the product price)
  updated_at timestamptz not null default now(),
  primary key (account_id, product_id)
);
create table if not exists meat_invoices (
  id bigserial primary key,
  account_id bigint not null references meat_accounts(id),
  status text not null default 'order' check (status in ('order','sent')),   -- order = waiting for weights; sent = invoice made
  inv_no text not null default '',
  inv_date date,
  deliver_on date,
  lines jsonb not null default '[]',      -- [{pid, code, name, ord, lb, price}]
  total numeric(12,2) not null default 0,
  note text not null default '',
  source text not null default 'office',  -- office, text, qb
  voided boolean not null default false,
  sent_at timestamptz,
  sent_to text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists meat_invoices_no on meat_invoices (inv_no) where inv_no <> '';
create index if not exists meat_invoices_acc on meat_invoices (account_id);
create table if not exists meat_payments (
  id bigserial primary key,
  account_id bigint not null references meat_accounts(id),
  paid_on date not null,
  amount numeric(12,2) not null check (amount > 0),
  ptype text not null default 'check',
  ref text not null default '',
  note text not null default '',
  applied jsonb not null default '{}',    -- {"<invoice id>": amount}
  voided boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists meat_emails (
  id bigserial primary key,
  invoice_id bigint references meat_invoices(id),
  inv_no text not null default '',
  to_list text[] not null default '{}',
  cc_list text[] not null default '{}',
  ok boolean not null default false,
  error text,
  sent_by uuid,
  sent_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['meat_accounts','meat_products','meat_prices','meat_invoices','meat_payments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists p_%s_r on %I', t, t);
    execute format('drop policy if exists p_%s_i on %I', t, t);
    execute format('drop policy if exists p_%s_u on %I', t, t);
    execute format('create policy p_%s_r on %I for select using (app_has_page(''meatbill''))', t, t);
    execute format('create policy p_%s_i on %I for insert with check (app_has_page(''meatbill''))', t, t);
    execute format('create policy p_%s_u on %I for update using (app_has_page(''meatbill'')) with check (app_has_page(''meatbill''))', t, t);
    execute format('drop trigger if exists audit_%s on %I', t, t);
    execute format('create trigger audit_%s after insert or update on %I for each row execute function audit_row()', t, t);
    execute format('drop trigger if exists nd_%s on %I', t, t);
    execute format('create trigger nd_%s before delete on %I for each row execute function no_delete()', t, t);
  end loop;
end $$;
alter table meat_emails enable row level security;
drop policy if exists p_meat_emails_r on meat_emails;
create policy p_meat_emails_r on meat_emails for select using (app_has_page('meatbill'));
-- Next invoice number: the same QuickBooks counter as the agency invoices (last number + 1), taken safely.
create or replace function meat_next_inv_no() returns text
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if not app_has_page('meatbill') then raise exception 'not allowed'; end if;
  update app_settings set value = jsonb_build_object('n', (value->>'n')::bigint + 1), updated_at = now()
   where key = 'invoice_last' and (value->>'n') ~ '^[0-9]+$'
   returning (value->>'n')::bigint into n;
  if n is null then raise exception 'Set the last QuickBooks invoice number first (Billing > Settings > Invoice numbers).'; end if;
  return n::text;
end $$;
grant execute on function meat_next_inv_no() to authenticated;

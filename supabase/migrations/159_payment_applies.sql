-- b766 (owner): a payment can be applied to one or more invoices of the same company, each in full or in part (like QuickBooks).
-- A payment may be bigger than what is applied; the rest still lowers the balance (balance = invoices - payments, unchanged).
-- Voided payments and voided invoices are ignored. Old payments can be edited to add their invoices.
create table if not exists payment_applies (
  id bigserial primary key,
  payment_id bigint not null references payments(id),
  invoice_id bigint not null references invoices(id),
  amount numeric(14,2) not null check (amount > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (payment_id, invoice_id)
);
alter table payment_applies enable row level security;
drop policy if exists p_pa_read on payment_applies;
create policy p_pa_read on payment_applies for select using (app_is_owner() or app_has_page('billing'));

-- Save (new or edit) a payment with its invoice applications in one step, checked on the server.
create or replace function pay_save(p_id bigint, p jsonb, p_applies jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  pid bigint; amt numeric(14,2); co text; a jsonb; inv record; used numeric(14,2); tot numeric(14,2) := 0; v numeric(14,2);
begin
  if auth.uid() is null or not (app_is_owner() or app_has_page('billing')) then raise exception 'not allowed'; end if;
  amt := round((p->>'amount')::numeric, 2);
  co := p->>'company';
  if amt is null or amt <= 0 then raise exception 'Enter the amount (a number above 0).'; end if;
  if coalesce(p->>'paid_on','') = '' then raise exception 'Choose the date.'; end if;
  if p_id is null then
    insert into payments(company, paid_on, amount, ptype, ref, note)
    values (co, (p->>'paid_on')::date, amt, coalesce(p->>'ptype','check'), coalesce(p->>'ref',''), coalesce(p->>'note',''))
    returning id into pid;
  else
    select company into co from payments where id = p_id and not voided;
    if co is null then raise exception 'That payment was not found or is voided.'; end if;
    update payments set paid_on = (p->>'paid_on')::date, amount = amt, ptype = coalesce(p->>'ptype', ptype),
           ref = coalesce(p->>'ref', ref), note = coalesce(p->>'note', note)
     where id = p_id;
    pid := p_id;
    delete from payment_applies where payment_id = pid;
  end if;
  for a in select * from jsonb_array_elements(coalesce(p_applies, '[]'::jsonb)) loop
    v := round((a->>'amount')::numeric, 2);
    if v is null or v <= 0 then continue; end if;
    select * into inv from invoices where id = (a->>'invoice_id')::bigint;
    if inv.id is null or inv.voided or inv.company <> co then raise exception 'Invoice % is not an open invoice of this company.', a->>'invoice_id'; end if;
    select coalesce(sum(pa.amount), 0) into used from payment_applies pa join payments py on py.id = pa.payment_id
     where pa.invoice_id = inv.id and not py.voided and pa.payment_id <> pid;
    if v > inv.amount - used + 0.001 then raise exception 'Invoice % has only % open.', coalesce(nullif(inv.inv_no,''), inv.id::text), (inv.amount - used); end if;
    tot := tot + v;
    insert into payment_applies(payment_id, invoice_id, amount) values (pid, inv.id, v);
  end loop;
  if tot > amt + 0.001 then raise exception 'The invoices ticked (%) are more than the payment (%).', tot, amt; end if;
  return pid;
end $$;
revoke all on function pay_save(bigint, jsonb, jsonb) from public;
grant execute on function pay_save(bigint, jsonb, jsonb) to authenticated;
select 'ok' as r;

-- Vendor list for the Raw Menu: name, address, email. Items keep their vendor name as text; this table only adds the details.
create table if not exists raw_vendors (
 id bigserial primary key,
 name text not null unique,
 address text,
 email text,
 created_at timestamptz default now()
);
alter table raw_vendors enable row level security;
drop policy if exists p_raw_vendors_all on raw_vendors;
create policy p_raw_vendors_all on raw_vendors for all using (app_is_owner() or app_has_page('raw')) with check (app_is_owner() or app_has_page('raw'));
drop trigger if exists audit_raw_vendors on raw_vendors;
drop trigger if exists nd_raw_vendors on raw_vendors;
create trigger audit_raw_vendors after insert or update on raw_vendors for each row execute function audit_row();
create trigger nd_raw_vendors before delete on raw_vendors for each row execute function no_delete();
select 'ok' as r;

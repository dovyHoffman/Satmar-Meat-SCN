-- A deleted vendor is only hidden (nothing is ever removed from the database).
alter table raw_vendors add column if not exists hidden boolean default false;
select 'ok' as r;

-- b911 (owner): a Middleton customer's area is worked out from the address, unless the area was set by hand on the card (area_set).
alter table customers add column if not exists area_set boolean not null default false;
select count(*) as r from customers where area_set;

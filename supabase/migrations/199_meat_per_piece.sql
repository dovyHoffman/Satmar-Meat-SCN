-- b894: a product is priced per LB (default) or per piece. 9138 (Chicken Bottom Capons) is per piece.
alter table meat_products add column if not exists per text not null default 'lb';
alter table meat_products drop constraint if exists meat_products_per_check;
alter table meat_products add constraint meat_products_per_check check (per in ('lb','pc'));
update meat_products set per = 'pc' where code = '9138';
notify pgrst, 'reload schema';
select code, per, price_lb from meat_products where code = '9138';

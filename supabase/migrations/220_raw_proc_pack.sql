-- b1004 (owner, Dec 30): Raw menu > week > Items: where each item is processed and packed, and how many units each place makes.
-- proc / pack = {"823 Kitchen":600,"82 Store":400}. Per week only (a new week starts empty).
alter table raw_week_items add column if not exists proc jsonb default '{}'::jsonb;
alter table raw_week_items add column if not exists pack jsonb default '{}'::jsonb;
notify pgrst, 'reload schema';
select count(*)::text as r from information_schema.columns where table_name='raw_week_items' and column_name in ('proc','pack');

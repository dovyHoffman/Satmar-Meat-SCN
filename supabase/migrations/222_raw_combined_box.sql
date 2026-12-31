-- b1012 (owner, Dec 30): a meat box (S, M, L) added on the Raw menu becomes a combined box (meat + raw groceries, one budget).
alter table raw_week_counts add column if not exists raw_too boolean default false;
notify pgrst, 'reload schema';
select count(*)::text as r from information_schema.columns where table_name='raw_week_counts' and column_name='raw_too';

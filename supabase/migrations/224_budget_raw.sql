-- b1022 (owner, Dec 30): a box used by two departments has a budget in each. budget = the box's home budget (Kitchen for H/F/E/3, Meat for S/M/L, Raw for the rest); budget_raw = the Raw part of a Kitchen or Meat box.
alter table raw_week_counts add column if not exists budget_raw numeric;
alter table raw_week_counts alter column raw_too set default false;
select column_name::text as r from information_schema.columns where table_name='raw_week_counts' and column_name='budget_raw';

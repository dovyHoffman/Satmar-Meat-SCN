-- b881: a private token for the scheduled "waiting for price" check (no access for site users; RLS on, no policies)
create table if not exists meat_cron (id int primary key default 1, token text not null default md5(random()::text || clock_timestamp()::text) || md5(random()::text));
alter table meat_cron enable row level security;
revoke all on meat_cron from anon, authenticated;
insert into meat_cron (id) values (1) on conflict (id) do nothing;
select count(*) as rows from meat_cron;

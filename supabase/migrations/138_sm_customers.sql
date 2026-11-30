-- SM = customers added by hand (no agency). Box code is typed by hand. Never billed.
alter table customers add column if not exists box_code text not null default '';
insert into agencies (code, name) values ('SM','SM') on conflict (code) do nothing;
select 'ok' as r;

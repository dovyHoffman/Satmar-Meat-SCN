-- Phone and cell for each vendor (cell is the one used most for new vendors).
alter table raw_vendors add column if not exists phone text;
alter table raw_vendors add column if not exists cell text;
select 'ok' as r;

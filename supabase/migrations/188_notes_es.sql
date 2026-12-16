-- b829 (owner): Spanish delivery notes for Lee and Bedford (shown under Delivery notes, used on the labels / delivery file).
-- notes_es = the Spanish; notes_es_src = the English notes it was made from (when the notes change, it is made again).
alter table customers add column if not exists notes_es text;
alter table customers add column if not exists notes_es_src text;
select 'ok' as r;

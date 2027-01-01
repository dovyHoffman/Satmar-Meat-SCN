-- b1054 (owner, Dec 31): Menu > Processing page (25 Waverly): per item a done tick and the container it is in.
create table if not exists raw_proc_status(
  item_id bigint not null references raw_week_items(id) on delete cascade,
  place text not null,
  done boolean not null default false,
  container text,
  updated_by text,
  updated_at timestamptz default now(),
  primary key(item_id,place));
alter table raw_proc_status enable row level security;
drop policy if exists p_raw_proc_status_all on raw_proc_status;
create policy p_raw_proc_status_all on raw_proc_status for all
  using (app_is_owner() or app_has_page('processing') or app_has_page('raw') or app_has_page('meat') or app_has_page('kitchen'))
  with check (app_is_owner() or app_has_page('processing') or app_has_page('raw') or app_has_page('meat') or app_has_page('kitchen'));
-- the Processing page reads the menu weeks (read only)
do $$ declare t text; begin
 foreach t in array array['raw_weeks','raw_week_items','raw_items','raw_week_counts','raw_box_types'] loop
  execute format('drop policy if exists p_%1$s_proc_sel on %1$s', t);
  execute format('create policy p_%1$s_proc_sel on %1$s for select using (app_has_page(''processing''))', t);
 end loop; end $$;
notify pgrst, 'reload schema';
select count(*)::text as r from pg_policies where policyname like '%proc%';

-- Billing: each finished week is worked out once and saved here, so the Billing page opens straight away
create table if not exists billing_week_cache(
  week date primary key,
  data jsonb not null,
  saved_at timestamptz not null default now()
);
alter table billing_week_cache enable row level security;
drop policy if exists p_bwc_all on billing_week_cache;
create policy p_bwc_all on billing_week_cache for all to authenticated
  using (app_is_owner() or app_has_page('billing'))
  with check (app_is_owner() or app_has_page('billing'));
-- the last billing-sheet week (weeks after it are billed from the list)
create or replace function billing_last_sheet() returns date
language sql stable security definer set search_path = public as $$
  select case when (select app_has_page('billing') or app_is_owner()) then (select max(tab_date) from billing_import) else null end
$$;
grant execute on function billing_last_sheet() to authenticated;

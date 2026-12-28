-- b964 (owner, Dec 28): Updates & comments > Customer comments. One row per comment on a customer.
-- Resolve = resolved_at/by. Delete only after resolved, and only soft (deleted_at/by): rows are never removed.
create table if not exists customer_comments (
  id bigserial primary key,
  cust_id text not null,
  agency text default '',
  ref text default '',
  body text not null,
  by_name text default '',
  created_at timestamptz default now(),
  resolved_at timestamptz,
  resolved_by text,
  deleted_at timestamptz,
  deleted_by text
);
create index if not exists customer_comments_cust on customer_comments(cust_id);
alter table customer_comments enable row level security;
drop policy if exists p_cc_r on customer_comments;
create policy p_cc_r on customer_comments for select using (app_has_page('changes') or app_has_page('customers') or app_is_owner());
drop policy if exists p_cc_i on customer_comments;
create policy p_cc_i on customer_comments for insert with check (app_has_page('changes') or app_has_page('customers') or app_is_owner());
drop policy if exists p_cc_u on customer_comments;
create policy p_cc_u on customer_comments for update using (app_has_page('changes') or app_has_page('customers') or app_is_owner()) with check (app_has_page('changes') or app_has_page('customers') or app_is_owner());
grant select, insert, update on customer_comments to authenticated;
grant usage, select on sequence customer_comments_id_seq to authenticated;
notify pgrst, 'reload schema';
select count(*) as comments from customer_comments;

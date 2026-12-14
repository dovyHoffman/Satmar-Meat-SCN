-- b808 (owner): the Not active button takes the customer off this week's billing list; the owner may delete billing_snap lines.
drop policy if exists p_billing_snap_del on billing_snap;
create policy p_billing_snap_del on billing_snap for delete to authenticated using (app_is_owner());
select count(*)::text as r from pg_policies where tablename='billing_snap' and cmd='DELETE';

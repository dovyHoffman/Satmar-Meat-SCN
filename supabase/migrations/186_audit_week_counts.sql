-- b822 (owner): deleting a box from a week is saved in History (who, when, what the box had that week)
drop trigger if exists audit_raw_week_counts on raw_week_counts;
create trigger audit_raw_week_counts after insert or update or delete on raw_week_counts for each row execute function audit_row();
select 'ok' as r;

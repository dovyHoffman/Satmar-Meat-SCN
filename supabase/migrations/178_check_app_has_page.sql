-- Read only: shows how page access is checked (no change).
select pg_get_functiondef(p.oid) as def from pg_proc p where p.proname in ('app_has_page','audit_row','no_delete');

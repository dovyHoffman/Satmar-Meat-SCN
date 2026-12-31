-- read-only check: how page access is decided
select pg_get_functiondef(p.oid) from pg_proc p where proname in ('app_has_page','app_is_owner');

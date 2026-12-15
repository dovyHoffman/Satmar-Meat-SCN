-- read-only: show the audit_row function (no data)
select json_build_object('f',pg_get_functiondef('audit_row'::regproc)) as r;

select has_table_privilege('service_role','public.meat_cron','select') as svc, (select length(token) from meat_cron where id=1) as len;

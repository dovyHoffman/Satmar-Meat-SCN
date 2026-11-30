select column_name, is_nullable, column_default, is_generated, data_type from information_schema.columns where table_name='customers' and table_schema='public' order by ordinal_position;
select policyname, cmd, roles from pg_policies where tablename='customers';
select code, name from agencies order by code;

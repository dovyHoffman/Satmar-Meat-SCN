select json_build_object(
 'cols',(select json_agg(json_build_array(column_name,is_nullable,column_default,is_generated)) from information_schema.columns where table_name='customers' and table_schema='public'),
 'pol',(select json_agg(json_build_array(policyname,cmd)) from pg_policies where tablename='customers')) as r;

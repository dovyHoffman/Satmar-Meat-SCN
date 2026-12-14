-- read-only check: the read rules on customers (no customer data)
select json_agg(json_build_object('n',policyname,'cmd',cmd,'q',left(qual,300)))::text as r from pg_policies where tablename='customers';

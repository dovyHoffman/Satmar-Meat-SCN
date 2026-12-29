-- b976 (owner): new user type "Employee": starts with no pages; the owner ticks pages one by one.
alter type role_t add value if not exists 'employee';
select pg_get_functiondef('app_has_page(text)'::regprocedure) as def;

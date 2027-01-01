-- read only: how passwords are stored (counts only, no names)
select string_agg(k||': '||n, ' | ') as r from (select coalesce(left(encrypted_password,4),'NULL')||' len'||coalesce(length(encrypted_password),0)::text as k, count(*)::text as n from auth.users group by 1) x;

-- read only: how passwords are stored (counts only, no names)
select coalesce(left(encrypted_password,4),'NULL')||' len'||coalesce(length(encrypted_password),0)||' : '||count(*) as r from auth.users group by 1 order by 1;

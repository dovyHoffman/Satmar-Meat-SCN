-- b1076 (owner, Jan 1): everyone must have a password. my_has_password(): does the signed-in user have one?
-- users_without_password(): for Owner / Admin, who has none yet (Settings > users shows "No password yet").
create or replace function my_has_password() returns boolean language sql security definer set search_path=public,auth stable as $$
  select coalesce((select coalesce(encrypted_password,'')<>'' from auth.users where id=auth.uid()),true)
$$;
revoke all on function my_has_password() from public;
grant execute on function my_has_password() to authenticated;
create or replace function users_without_password() returns setof uuid language sql security definer set search_path=public,auth stable as $$
  select u.id from auth.users u
  where coalesce(u.encrypted_password,'')=''
    and exists(select 1 from profiles p where p.id=auth.uid() and p.role in ('owner','admin'))
$$;
revoke all on function users_without_password() from public;
grant execute on function users_without_password() to authenticated;
notify pgrst, 'reload schema';
select 'ok'::text as r;

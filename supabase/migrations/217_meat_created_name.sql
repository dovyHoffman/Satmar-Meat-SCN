-- b991: show who entered each order (name kept on the order, filled for old ones too)
alter table meat_invoices add column if not exists created_name text;
update meat_invoices m set created_name = p.name from profiles p where p.id = m.created_by and m.created_name is null;
create or replace function meat_set_created_name() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_name is null then
    select name into new.created_name from profiles where id = coalesce(new.created_by, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists t_meat_created_name on meat_invoices;
create trigger t_meat_created_name before insert on meat_invoices for each row execute function meat_set_created_name();
notify pgrst, 'reload schema';
select count(*) filter (where created_name is not null) as named, count(*) as total from meat_invoices where source is distinct from 'qb' and source is distinct from 'pos';

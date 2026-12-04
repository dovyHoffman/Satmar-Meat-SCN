-- New list upload: fill a customer's date of birth from the agency file (only where it is still empty)
create or replace function fill_dob(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not app_is_owner() then raise exception 'owner only'; end if;
  update customers c set dob = x.dob
  from jsonb_to_recordset(p) as x(agency text, ref text, dob date)
  where c.dob is null and x.dob is not null
    and upper(c.agency) = upper(x.agency)
    and c.id_norm = lower(regexp_replace(x.ref,'[\s\-]+','','g'));
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function fill_dob(jsonb) to authenticated;

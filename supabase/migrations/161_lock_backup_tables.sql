-- Supabase security warning (rls_disabled_in_public): old backup tables bk_* had Row-Level Security off,
-- so they could be read through the public API. The site never uses them. Lock them: RLS on with no policies
-- (only the database owner/service can read them) and remove API access. Nothing is deleted.
do $$ declare t text; begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity and c.relname like 'bk\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;
select json_agg(c.relname) as r from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

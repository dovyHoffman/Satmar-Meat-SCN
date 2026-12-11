-- read-only check: which public tables have Row-Level Security turned off (Supabase security warning, Dec 2026)
select json_agg(json_build_object('t', c.relname, 'rows', c.reltuples::bigint)) as r
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

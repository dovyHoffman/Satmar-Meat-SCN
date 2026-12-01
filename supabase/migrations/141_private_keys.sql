-- Server-only secrets (e.g. the ElevenLabs key). RLS on, NO policies: only edge functions (service role) can read or write. The website can never read it.
create table if not exists private_keys (name text primary key, value text not null, updated_at timestamptz not null default now(), updated_by text);
alter table private_keys enable row level security;
revoke all on private_keys from anon, authenticated;
select 'ok' as r;

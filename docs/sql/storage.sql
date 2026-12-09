-- Veðurvaki data storage in Supabase: guests, guest requests, vouchers, outbox, audit log, API keys, webhooks,
-- recorded decisions (training data) and the admin-edited config (tours, settings, policy, cameras, thresholds).
-- Run once in Supabase → SQL Editor (safe to run again). Accounts have their own table: docs/sql/users.sql.
--
-- The server talks to this table with the service-role key (server side only). Row Level Security is ON
-- with no policies, so the public "anon" key cannot read or change anything here.
create table if not exists public.vv_records (
  collection  text        not null,            -- e.g. guests, cases, vouchers, ingest_outcomes, _config
  id          text        not null,
  data        jsonb,                            -- null when deleted
  deleted     boolean     not null default false,
  updated_at  timestamptz not null default now(),
  primary key (collection, id)
);
create index if not exists vv_records_updated_at on public.vv_records (updated_at);

-- updated_at is always set by the database, so every server instance can ask "what changed since …".
create or replace function public.vv_touch() returns trigger language plpgsql as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists vv_records_touch on public.vv_records;
create trigger vv_records_touch before insert or update on public.vv_records
  for each row execute function public.vv_touch();

alter table public.vv_records enable row level security;

-- Veðurvaki user accounts in Supabase. Run once in Supabase → SQL Editor.
-- The server talks to this table with the service-role key (server side only). Row Level Security is ON
-- with no policies, so the public "anon" key cannot read or change anything here.
create table if not exists public.vv_users (
  id             text primary key,
  email          text not null unique,
  name           text not null default '',
  role           text not null check (role in ('admin', 'dashboard')),
  status         text not null check (status in ('active', 'pending', 'disabled')),
  password_hash  text not null,
  created_at     timestamptz not null default now(),
  approved_by    text,
  last_login_at  timestamptz
);
alter table public.vv_users enable row level security;

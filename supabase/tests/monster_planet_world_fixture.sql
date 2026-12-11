-- Dependencies of the planet migration for a disposable PostgreSQL instance.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema learning_private;
create table auth.users(id uuid primary key,is_anonymous boolean default false,deleted_at timestamptz,created_at timestamptz default now());
create table public.sessions(id uuid primary key,user_id uuid,library_tag text);
create table public.words(id uuid primary key,user_id uuid not null,text text,language text,tags text[],session_id uuid,created_at timestamptz default now(),deleted boolean,deleted_at timestamptz);
create table public.user_profiles(user_id uuid primary key,username text);
create table learning_private.word_events(user_id uuid,event_id text,word_id uuid,occurred_at bigint,payload jsonb,received_at timestamptz default now());
create function learning_private.append_learning_events_v1(p_events jsonb) returns jsonb language sql as $$select p_events$$;

-- Aggregates used by the public territory owner profile.
create table public.leaderboards(user_id uuid,total_score numeric);
create table public.user_wallets(user_id uuid,balance integer);
create function auth.uid() returns uuid language sql stable as
$$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as
$$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;

-- Manual historical word plus a tagged dictionary word and an unverified legacy word.
insert into auth.users(id) values('aaaaaaaa-0000-4000-8000-000000000000'),('bbbbbbbb-0000-4000-8000-000000000000');
insert into public.sessions(id,user_id,library_tag) values
  ('aaaaaaaa-1111-4000-8000-000000000000','aaaaaaaa-0000-4000-8000-000000000000','Custom'),
  ('bbbbbbbb-1111-4000-8000-000000000000','bbbbbbbb-0000-4000-8000-000000000000','TOEFL');
insert into public.words(id,user_id,session_id,text,language,tags) values
  ('aaaaaaaa-2222-4000-8000-000000000000','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4000-8000-000000000000','amber','en','{Custom}'),
  ('bbbbbbbb-2222-4000-8000-000000000000','bbbbbbbb-0000-4000-8000-000000000000','bbbbbbbb-1111-4000-8000-000000000000','jade','en','{Custom}'),
  ('aaaaaaaa-3333-4000-8000-000000000000','aaaaaaaa-0000-4000-8000-000000000000','aaaaaaaa-1111-4000-8000-000000000000','uncertain','en','{}');
insert into learning_private.word_events(user_id,event_id,word_id,occurred_at,payload)
values('aaaaaaaa-0000-4000-8000-000000000000','verified-past','aaaaaaaa-2222-4000-8000-000000000000',1733000000000,'{"kind":"answer","outcome":"independent"}'),
('aaaaaaaa-0000-4000-8000-000000000000','old-snapshot','aaaaaaaa-3333-4000-8000-000000000000',1733000000001,'{"kind":"legacy_snapshot","outcome":"independent"}');

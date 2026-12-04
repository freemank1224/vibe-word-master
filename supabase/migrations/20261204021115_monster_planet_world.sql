begin;
create schema if not exists monster_planet_private;
revoke all on schema monster_planet_private from public, anon, authenticated;

-- A single compare-and-swap revision covers all learning receipts, challenges and the map.
create table monster_planet_private.world (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  map jsonb not null default '{"owners":[],"transfers":[],"duels":[],"history":{}}'
);
insert into monster_planet_private.world default values;
create table monster_planet_private.manual_words (
  user_id uuid not null references auth.users on delete cascade,
  word_key text not null,
  earned_on date not null,
  primary key (user_id,word_key)
);
create index planet_manual_by_day on monster_planet_private.manual_words(user_id,earned_on);
create table monster_planet_private.reviews (
  user_id uuid not null references auth.users on delete cascade,
  earned_on date not null,
  word_key text not null,
  receipt bigint generated always as identity,
  occurred_at bigint not null,
  event_id text not null,
  received_on date not null,
  independent boolean not null,
  primary key (user_id,earned_on,word_key)
);
alter table public.words add column if not exists planet_manual boolean not null default false;

create function monster_planet_private.word_key(p_text text,p_language text) returns text
language sql immutable strict set search_path='' as $$
  select lower(trim(p_language)) || ':' || regexp_replace(translate(lower(trim(normalize(p_text, NFKC))), '‘’', ''''''), '\s+', ' ', 'g')
$$;
-- Existing editor-created batches use Custom; preset imports create named
-- dictionary batches. Require both original session ownership and the explicit
-- Custom word tag (also the project's manual-word achievement convention).
insert into monster_planet_private.manual_words(user_id,word_key,earned_on)
select w.user_id,monster_planet_private.word_key(w.text,coalesce(nullif(trim(w.language),''),'en')),
  (min(least(w.created_at,now())) at time zone 'Asia/Shanghai')::date
from public.words w join public.sessions s on s.id=w.session_id and s.user_id=w.user_id
where s.library_tag='Custom' and w.tags @> array['Custom']::text[] and length(trim(w.text))>0 and w.created_at is not null
group by 1,2;

create function monster_planet_private.record_word() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.planet_manual and length(trim(new.text))>0 then
    insert into monster_planet_private.manual_words values(new.user_id,
      monster_planet_private.word_key(new.text,coalesce(nullif(trim(new.language),''),'en')),
      (statement_timestamp() at time zone 'Asia/Shanghai')::date)
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger monster_planet_manual after insert on public.words for each row execute function monster_planet_private.record_word();

-- Older answer receipts lack reveal/definition flags. Independent successes are verified.
-- Do not infer manual provenance or an actual submitted wrong answer from an old snapshot.
insert into monster_planet_private.reviews(user_id,earned_on,word_key,occurred_at,event_id,received_on,independent)
select s.user_id,s.day,s.key,s.occurred_at,s.event_id,s.received_on,true from (
  select e.user_id, (to_timestamp(e.occurred_at/1000.0) at time zone 'Asia/Shanghai')::date as day,
    monster_planet_private.word_key(w.text,coalesce(nullif(trim(w.language),''),'en')) key,
    e.occurred_at,e.event_id,(e.received_at at time zone 'Asia/Shanghai')::date received_on,
    e.payload->>'outcome' outcome,
    row_number() over(partition by e.user_id,(to_timestamp(e.occurred_at/1000.0) at time zone 'Asia/Shanghai')::date,
      monster_planet_private.word_key(w.text,coalesce(nullif(trim(w.language),''),'en')) order by e.occurred_at,e.event_id collate "C") n
  from learning_private.word_events e join public.words w on w.id=e.word_id and w.user_id=e.user_id
  where e.payload->>'kind'='answer'
) s where s.n=1 and s.outcome='independent' order by s.user_id,s.day,s.occurred_at,s.event_id;

-- The existing authenticated event writer verifies word ownership and core outcomes.
-- Supplemental submission flags travel in the same transaction as the idempotent receipt.
create or replace function public.append_learning_events_v1(p_events jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
  perform set_config('monster_planet.attempts',p_events::text,true);
  return learning_private.append_learning_events_v1(p_events);
end $$;

create function monster_planet_private.record_review() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_attempt jsonb; v_key text; v_day date; v_received date;
begin
  if new.payload->>'kind' <> 'answer' then return null; end if;
  select a into v_attempt from jsonb_array_elements(coalesce(nullif(current_setting('monster_planet.attempts',true),''),'[]')::jsonb) a
    where a->>'event_id'=new.event_id and a->>'word_id'=new.word_id::text limit 1;
  if v_attempt->'submitted'='false'::jsonb or
      ((v_attempt->>'submitted') is distinct from 'true' and new.payload->>'outcome'='incorrect') then return null; end if;
  select monster_planet_private.word_key(w.text,coalesce(nullif(trim(w.language),''),'en')) into strict v_key
    from public.words w where w.id=new.word_id and w.user_id=new.user_id;
  v_day:=(least(to_timestamp(new.occurred_at/1000.0),new.received_at) at time zone 'Asia/Shanghai')::date;
  v_received:=(new.received_at at time zone 'Asia/Shanghai')::date;
  -- Receipt order fixes both the first accepted answer and the daily cap; a late
  -- offline answer cannot remove effort already earned or rewrite a settled duel.
  insert into monster_planet_private.reviews(user_id,earned_on,word_key,occurred_at,event_id,received_on,independent)
    values(new.user_id,v_day,v_key,new.occurred_at,new.event_id,v_received,
      new.payload->>'outcome'='independent' and (v_attempt->>'used_definition') is distinct from 'true')
    on conflict(user_id,earned_on,word_key) do nothing;
  return null;
end $$;
create trigger monster_planet_review after insert on learning_private.word_events for each row execute function monster_planet_private.record_review();
-- Incremental rollups keep a normal map poll proportional to the roster and live
-- duels. First accepted submissions/words retain their credit as offline data arrives.
create table monster_planet_private.players (
  user_id uuid primary key references auth.users on delete cascade,
  eligible boolean not null default false,
  score bigint not null default 0,
  active_days integer not null default 0
);
create table monster_planet_private.daily (
  user_id uuid not null references auth.users on delete cascade,
  earned_on date not null,
  added integer not null default 0,
  reviewed integer not null default 0,
  independent integer not null default 0,
  primary key(user_id,earned_on)
);
insert into monster_planet_private.daily(user_id,earned_on,reviewed,independent)
select user_id,earned_on,count(*),count(*) filter(where independent) from (
  select r.*,row_number() over(partition by user_id,earned_on order by receipt) pos
  from monster_planet_private.reviews r
) firsts where pos<=20 group by user_id,earned_on;
insert into monster_planet_private.daily(user_id,earned_on,added)
select user_id,earned_on,least(count(*),12) from monster_planet_private.manual_words group by user_id,earned_on
on conflict(user_id,earned_on) do update set added=excluded.added;
insert into monster_planet_private.players(user_id,eligible,score,active_days)
select user_id,bool_or(added>0),sum(added*2+reviewed+2*independent)+4*(count(*) filter(where added>=3 or reviewed>=5)/3),
  count(*) filter(where added>=3 or reviewed>=5) from monster_planet_private.daily group by user_id;

create function monster_planet_private.credit() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  is_word boolean:=tg_table_name='manual_words';
  today monster_planet_private.daily;
  days integer;
  delta integer:=0;
  milestone integer:=0;
begin
  insert into monster_planet_private.players(user_id) values(new.user_id) on conflict do nothing;
  select active_days into strict days from monster_planet_private.players where user_id=new.user_id for update;
  insert into monster_planet_private.daily(user_id,earned_on) values(new.user_id,new.earned_on) on conflict do nothing;
  select * into strict today from monster_planet_private.daily where user_id=new.user_id and earned_on=new.earned_on;
  if is_word and today.added<12 then
    delta:=2;
    milestone:=(today.added=2 and today.reviewed<5)::integer;
    update monster_planet_private.daily set added=added+1 where user_id=new.user_id and earned_on=new.earned_on;
  elsif not is_word and today.reviewed<20 then
    delta:=1 + 2*new.independent::integer;
    milestone:=(today.reviewed=4 and today.added<3)::integer;
    update monster_planet_private.daily set reviewed=reviewed+1,independent=independent+new.independent::integer
      where user_id=new.user_id and earned_on=new.earned_on;
  end if;
  if milestone=1 and (days+1)%3=0 then delta:=delta+4; end if;
  if delta>0 then
    update monster_planet_private.players set score=score+delta,active_days=active_days+milestone,
      eligible=eligible or is_word where user_id=new.user_id;
  end if;
  -- Also invalidates on a new on-time duel answer even when offline reviews filled its daily cap.
  update monster_planet_private.world set revision=revision+1;
  return null;
end $$;
create trigger monster_planet_word_change after insert on monster_planet_private.manual_words
  for each row execute function monster_planet_private.credit();
create trigger monster_planet_review_change after insert on monster_planet_private.reviews
  for each row execute function monster_planet_private.credit();
create function monster_planet_private.retire_player() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update monster_planet_private.world set revision=revision+1;
  return null;
end $$;
create trigger monster_planet_player_departure after delete on monster_planet_private.players
  for each row execute function monster_planet_private.retire_player();

-- GoTrue supports soft-deletion and anonymous-account conversion as well as deletion.
create trigger monster_planet_registration_change after update of deleted_at,is_anonymous on auth.users
  for each row when (old.deleted_at is distinct from new.deleted_at or old.is_anonymous is distinct from new.is_anonymous)
  execute function monster_planet_private.retire_player();

-- This RPC is available only to the edge function's service role. One MVCC snapshot
-- contains the whole world, score inputs and the deadlines used by the matching CAS.
create function public.monster_planet_input_v1() returns jsonb language sql stable security definer set search_path='' as $$
  with players as (
    select r.user_id::text id,coalesce(nullif(trim(p.username),''),'#'||left(r.user_id::text,8)) name,r.score as "learningScore"
    from monster_planet_private.players r join auth.users u on u.id=r.user_id
    left join public.user_profiles p on p.user_id=r.user_id
    where r.eligible and u.deleted_at is null and coalesce(u.is_anonymous,false)=false
  ), due as (
    select d->>'attacker' player,(d->>'taskDay')::date as day from monster_planet_private.world cross join lateral jsonb_array_elements(map->'duels') d where d->>'status'='accepted'
    union select d->>'defender',(d->>'taskDay')::date from monster_planet_private.world cross join lateral jsonb_array_elements(map->'duels') d where d->>'status'='accepted'
  ), tasks as (
    select player,day,sum(2+case when independent then 4 else 0 end+case when independent and pos in (5,15) then 5 else 0 end) score
    from (select d.player,d.day,r.independent,row_number() over(partition by d.player,d.day order by r.receipt) pos
      from due d join monster_planet_private.reviews r on r.user_id=d.player::uuid and r.earned_on=d.day and r.received_on=d.day) t
    where pos<=15 group by 1,2
  )
  select jsonb_build_object('revision',w.revision,'state',w.map,'day',(now() at time zone 'Asia/Shanghai')::date,
    'players',coalesce((select jsonb_agg(to_jsonb(p) order by id) from players p),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t)) from tasks t),'[]'::jsonb))
  from monster_planet_private.world w
$$;
create function public.monster_planet_publish_v1(p_revision bigint,p_day date,p_state jsonb) returns bigint
language sql volatile security definer set search_path='' as $$
  update monster_planet_private.world set map=p_state,revision=revision+1 where singleton and revision=p_revision
    and p_day=(clock_timestamp() at time zone 'Asia/Shanghai')::date returning revision
$$;
revoke all on function public.monster_planet_input_v1(),public.monster_planet_publish_v1(bigint,date,jsonb) from public,anon,authenticated;
grant execute on function public.monster_planet_input_v1(),public.monster_planet_publish_v1(bigint,date,jsonb) to service_role;
revoke all on all functions in schema monster_planet_private from public,anon,authenticated;
alter table monster_planet_private.world enable row level security;
alter table monster_planet_private.players enable row level security;
alter table monster_planet_private.daily enable row level security;
alter table monster_planet_private.reviews enable row level security;
alter table monster_planet_private.manual_words enable row level security;
commit;

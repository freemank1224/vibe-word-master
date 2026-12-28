begin;
set local lock_timeout = '3s';

-- Only the ADD WORDS create path sets this bit. planet_manual alone also
-- covers edits. Importers may later tag an existing word, so record eligibility
-- once, alongside the existing per-account first manual word receipt.
alter table public.words add column add_words_entry boolean not null default false;
-- Keep the planet's server receipt date. The ranking follows the original
-- practice day for offline uploads, just like the quiz event ledger.
alter table monster_planet_private.manual_words add column leaderboard_day date;
create index manual_ranking_day on monster_planet_private.manual_words(leaderboard_day, user_id)
  where leaderboard_day is not null;

create or replace function monster_planet_private.record_word() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.planet_manual and length(trim(new.text)) > 0 then
    insert into monster_planet_private.manual_words(user_id,word_key,earned_on,leaderboard_day)
    values(new.user_id,
      monster_planet_private.word_key(new.text,coalesce(nullif(trim(new.language),''),'en')),
      (statement_timestamp() at time zone 'Asia/Shanghai')::date,
      case when new.add_words_entry and not coalesce(new.deleted,false)
        and coalesce(new.tags @> array['Custom']::text[],false)
        and exists (select from public.sessions s where s.id=new.session_id
          and s.user_id=new.user_id and s.library_tag='Custom' and not coalesce(s.deleted,false))
        then (least(new.created_at,statement_timestamp()) at time zone 'Asia/Shanghai')::date end)
    on conflict do nothing;
  end if;
  return null;
end $$;

-- Keep the existing read RPC, global scores and rank history on one projection.
-- Both inputs are monotone. A zero-point round cannot create a ranking by itself.
create or replace function public.calculate_daily_leaderboard(p_date date default null)
returns table(users_processed bigint, calculation_timestamp timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  day_key date := least(coalesce(p_date,today),today);
begin
  -- Never rescore legacy days using a different unit of measurement.
  if day_key < date '2026-12-24' then
    return query select 0::bigint, statement_timestamp();
    return;
  end if;
  -- Different accounts may finish at once. Take the daily lock before reading
  -- either source so the last refresh sees every earlier committed score.
  perform pg_advisory_xact_lock(192804, day_key - date '2000-01-01');
  with additions as (
    select user_id, count(*)::integer as added
    from monster_planet_private.manual_words
    where leaderboard_day=day_key group by user_id
  ), tests as (
    select user_id, total_count, correct_count, total_points
    from public.daily_stats where date=day_key
  ), components as (
    select coalesce(t.user_id,a.user_id) as uid, coalesce(t.total_count,0) as tested,
      coalesce(t.correct_count,0) as correct, coalesce(a.added,0) as added,
      greatest(round(t.total_points,2),0) as test_points,
      least(coalesce(a.added,0),20)*10 as add_points
    from tests t full join additions a using(user_id)
  ), ranked as (
    select *, row_number() over(order by test_points + add_points desc,uid)::integer as pos
    from components where test_points + add_points > 0
  )
  insert into public.leaderboards as l (
    user_id,rank_date,total_score,test_count_score,new_words_score,accuracy_score,difficulty_score,
    tests_completed,new_words_added,accuracy_rate,avg_difficulty,rank_position
  )
  select uid,day_key,test_points+add_points,test_points,add_points,0,0,tested,added,
    coalesce(round(correct::numeric/nullif(tested,0),4),0),0,pos
  from ranked
  on conflict(user_id,rank_date) do update set
    total_score=excluded.total_score, test_count_score=excluded.test_count_score,
    new_words_score=excluded.new_words_score,accuracy_score=0,difficulty_score=0,
    tests_completed=excluded.tests_completed,new_words_added=excluded.new_words_added,
    accuracy_rate=excluded.accuracy_rate,avg_difficulty=0,
    rank_position=excluded.rank_position, updated_at=now()
  where (l.total_score,l.test_count_score,l.new_words_score,l.tests_completed,l.new_words_added,
         l.accuracy_rate,l.rank_position,l.accuracy_score,l.difficulty_score,l.avg_difficulty)
    is distinct from
        (excluded.total_score,excluded.test_count_score,excluded.new_words_score,excluded.tests_completed,
         excluded.new_words_added,excluded.accuracy_rate,excluded.rank_position,0,0,0);

  return query select count(*), statement_timestamp() from public.leaderboards where rank_date=day_key;
end $$;
revoke all on function public.calculate_daily_leaderboard(date) from public, anon, authenticated;

-- The row trigger above runs before this statement trigger. Refresh once per
-- affected day in lock order, and never for library imports or ordinary edits.
create function learning_private.refresh_added_word_rankings() returns trigger
language plpgsql security definer set search_path='' as $$
declare d date;
begin
  for d in
    select distinct (least(w.created_at,statement_timestamp()) at time zone 'Asia/Shanghai')::date
    from inserted_words w where w.add_words_entry and w.planet_manual order by 1
  loop
    perform public.calculate_daily_leaderboard(d);
  end loop;
  return null;
end $$;
revoke all on function learning_private.refresh_added_word_rankings() from public, anon, authenticated;
create trigger refresh_added_word_rankings after insert on public.words
  referencing new table as inserted_words
  for each statement execute function learning_private.refresh_added_word_rankings();

select * from public.calculate_daily_leaderboard(null);
commit;

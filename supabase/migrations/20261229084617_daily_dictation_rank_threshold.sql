begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';

-- Persist the actual rollout day. Late uploads for earlier Shanghai dates
-- must still use the ranking rule that was in force on the practice day.
create table learning_private.dictation_rank_threshold (
  effective_from date primary key,
  minimum_count integer not null check (minimum_count > 0)
);
alter table learning_private.dictation_rank_threshold enable row level security;
revoke all on learning_private.dictation_rank_threshold from public, anon, authenticated;

-- Separate dialogue totals, including zero-point rounds, from the daily
-- aggregate. Only scoring dialogue rounds receive the existing extra weight.
create index test_events_rank_dialogue_counts on learning_private.test_events(record_date,user_id)
  where event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%';

create or replace function public.calculate_daily_leaderboard(p_date date default null)
returns table(users_processed bigint, calculation_timestamp timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  day_key date := least(coalesce(p_date,today),today);
  minimum_words integer;
begin
  if day_key < date '2026-12-24' then
    return query select 0::bigint, statement_timestamp();
    return;
  end if;
  perform pg_advisory_xact_lock(192804, day_key - date '2000-01-01');

  select coalesce((select minimum_count from learning_private.dictation_rank_threshold
    where effective_from<=day_key order by effective_from desc limit 1),0) into minimum_words;

  with additions as (
    select user_id, count(*)::integer as added
    from monster_planet_private.manual_words
    where leaderboard_day=day_key group by user_id
  ), dialogue as (
    select user_id, sum(test_count)::integer as tested, sum(correct_count)::integer as correct,
      sum(points) as points, sum(test_count * case when event_id like 'dialogue:cloze:%'
        then 0.2 else 0.6 end) filter (where points>0) as extra
    from learning_private.test_events
    where record_date=day_key
      and (event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%')
    group by user_id
  ), tested_words as (
    select user_id,avg(error_count::numeric) as average
    from public.words
    where last_tested >= (day_key::timestamp at time zone 'Asia/Shanghai')
      and last_tested < ((day_key+1)::timestamp at time zone 'Asia/Shanghai')
      and tested and not coalesce(deleted,false)
    group by user_id
  ), eligibility as (
    -- Completed classic rounds (including Quick Test) accumulate for the day.
    -- Never filter the score ledger, personal stats or coin award transaction.
    select t.user_id, t.total_count, t.correct_count, t.total_points,
      minimum_words=0 or t.total_count-coalesce(d.tested,0) >= minimum_words as qualified,
      d.tested as dialogue_count, d.correct as dialogue_correct, d.points as dialogue_points, d.extra
    from public.daily_stats t left join dialogue d using(user_id)
    where t.date=day_key
  ), inputs as (
    select coalesce(t.user_id,a.user_id) as uid,coalesce(a.added,0) as added,
      coalesce(case when qualified then total_count else dialogue_count end,0) as tested,
      coalesce(case when qualified then correct_count else dialogue_correct end,0) as correct,
      coalesce(case when qualified then total_points else dialogue_points end,0)>0
        and coalesce(case when qualified then total_count else dialogue_count end,0)>0 as credited,
      t.qualified,coalesce(t.extra,0) as extra
    from eligibility t full join additions a using(user_id)
  ), metrics as (
    select i.*,
      least(1,greatest(0,i.correct::numeric/nullif(i.tested,0))) as accuracy,
      -- A later review moves words.last_tested to another day. Re-ranking a
      -- closed day (e.g. a late ADD WORDS upload) must keep its original average.
      case when not i.credited or not i.qualified then 0
           when day_key<today and prev.tests_completed>0 then prev.avg_difficulty
           else greatest(coalesce(w.average,0),0) end as difficulty
    from inputs i
    left join tested_words w on w.user_id=i.uid
    left join public.leaderboards prev on prev.user_id=i.uid and prev.rank_date=day_key
    where i.credited or i.added>0
  ), components as (
    select *,
      case when credited then least(tested+extra,100)*2.5 else 0 end as question_points,
      least(added,20)*10 as word_points,
      case when credited then round(accuracy*300,2) else 0 end as accuracy_points,
      round(least(difficulty,3)*250/3,2) as difficulty_points
    from metrics
  ), totals as (
    select *,question_points+word_points+accuracy_points+difficulty_points as score
    from components
  )
  insert into public.leaderboards as l (
    user_id,rank_date,total_score,test_count_score,new_words_score,accuracy_score,difficulty_score,
    tests_completed,new_words_added,accuracy_rate,avg_difficulty,rank_position
  )
  select uid,day_key,score,question_points,word_points,accuracy_points,difficulty_points,
    tested,added,round(accuracy,4),difficulty,row_number() over(order by score desc,uid)::integer
  from totals where score>0
  on conflict(user_id,rank_date) do update set
    total_score=excluded.total_score,test_count_score=excluded.test_count_score,
    new_words_score=excluded.new_words_score,accuracy_score=excluded.accuracy_score,
    difficulty_score=excluded.difficulty_score,tests_completed=excluded.tests_completed,
    new_words_added=excluded.new_words_added,accuracy_rate=excluded.accuracy_rate,
    avg_difficulty=excluded.avg_difficulty,rank_position=excluded.rank_position,updated_at=now()
  where (l.total_score,l.test_count_score,l.new_words_score,l.accuracy_score,l.difficulty_score,
         l.tests_completed,l.new_words_added,l.accuracy_rate,l.avg_difficulty,l.rank_position)
    is distinct from
        (excluded.total_score,excluded.test_count_score,excluded.new_words_score,excluded.accuracy_score,
         excluded.difficulty_score,excluded.tests_completed,excluded.new_words_added,
         excluded.accuracy_rate,excluded.avg_difficulty,excluded.rank_position);

  return query select count(*), statement_timestamp() from public.leaderboards where rank_date=day_key;
end $$;
revoke all on function public.calculate_daily_leaderboard(date) from public, anon, authenticated;

-- Never recalculate or remove existing standings during rollout. If a learner
-- has already scored today, let the entire day finish under the old rules.
-- Abort the migration rather than waiting behind an in-flight score write.
lock table public.daily_stats, public.leaderboards in share mode nowait;
with rollout as (select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today)
insert into learning_private.dictation_rank_threshold(effective_from, minimum_count)
select case when exists(select from public.daily_stats where date=today)
              or exists(select from public.leaderboards where rank_date=today)
            then today+1 else today end, 10
from rollout;
commit;

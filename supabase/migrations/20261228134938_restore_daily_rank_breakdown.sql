begin;
set local lock_timeout = '3s';
create index if not exists words_rank_last_tested on public.words(last_tested,user_id)
  where tested and not coalesce(deleted,false);
create index if not exists test_events_rank_dialogue on learning_private.test_events(record_date,user_id)
  where points>0 and (event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%');

-- A round's points measure typing speed and hints. They decide whether a test
-- earned credit, but are not in the same units as the four daily rank scores.
create or replace function public.calculate_daily_leaderboard(p_date date default null)
returns table(users_processed bigint, calculation_timestamp timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  day_key date := least(coalesce(p_date,today),today);
begin
  if day_key < date '2026-12-24' then
    return query select 0::bigint, statement_timestamp();
    return;
  end if;
  perform pg_advisory_xact_lock(192804, day_key - date '2000-01-01');

  with additions as (
    select user_id, count(*)::integer as added
    from monster_planet_private.manual_words
    where leaderboard_day=day_key group by user_id
  ), dialogue as (
    -- Only the extra question weight. daily_stats already includes these
    -- attempts, and its cumulative raw points already include the quiz bonus.
    select user_id, sum(test_count * case when event_id like 'dialogue:cloze:%'
        then 0.2 else 0.6 end) as extra
    from learning_private.test_events
    where record_date=day_key and points>0
      and (event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%')
    group by user_id
  ), tested_words as (
    select user_id,avg(error_count::numeric) as average
    from public.words
    where last_tested >= (day_key::timestamp at time zone 'Asia/Shanghai')
      and last_tested < ((day_key+1)::timestamp at time zone 'Asia/Shanghai')
      and tested and not coalesce(deleted,false)
    group by user_id
  ), inputs as (
    select coalesce(t.user_id,a.user_id) as uid,coalesce(a.added,0) as added,
      coalesce(t.total_count,0) as tested,coalesce(t.correct_count,0) as correct,
      coalesce(t.total_points,0)>0 and coalesce(t.total_count,0)>0 as credited
    from (select user_id,total_count,correct_count,total_points
      from public.daily_stats where date=day_key) t
    full join additions a using(user_id)
  ), metrics as (
    select i.*,coalesce(d.extra,0) as extra,
      least(1,greatest(0,i.correct::numeric/nullif(i.tested,0))) as accuracy,
      -- A later review moves words.last_tested to another day. Re-ranking a
      -- closed day (e.g. a late ADD WORDS upload) must keep its original average.
      case when not i.credited then 0
           when day_key<today and prev.tests_completed>0 then prev.avg_difficulty
           else greatest(coalesce(w.average,0),0) end as difficulty
    from inputs i
    left join dialogue d on d.user_id=i.uid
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

-- Word projections and round completions use separate offline queues. If
-- the last answer reaches the server second, include it in today's average.
-- An ordinary answer in an unfinished round does not refresh the board.
create function learning_private.refresh_late_rank_difficulty() returns trigger
language plpgsql security definer set search_path='' as $$
declare d date := (new.last_tested at time zone 'Asia/Shanghai')::date;
begin
  if d=(statement_timestamp() at time zone 'Asia/Shanghai')::date and exists (
    select from learning_private.word_events e
    join learning_private.test_events t on t.user_id=e.user_id
      and t.event_id=split_part(e.event_id,':',1) and t.record_date=d
    where e.user_id=new.user_id and e.word_id=new.id
      and e.occurred_at=round(extract(epoch from new.last_tested)*1000)::bigint
  ) then
    perform public.calculate_daily_leaderboard(d);
  end if;
  return null;
end $$;
revoke all on function learning_private.refresh_late_rank_difficulty() from public,anon,authenticated;
create trigger refresh_late_rank_difficulty after update of learning_revision on public.words
  for each row when (new.learning_revision is distinct from old.learning_revision and new.tested
    and (new.last_tested is distinct from old.last_tested or new.error_count is distinct from old.error_count))
  execute function learning_private.refresh_late_rank_difficulty();

-- Append components under the original RPC name. Already open clients know
-- these field names and will stop approximating them from counts and rates.
-- The result type changes, so replace just this signature (no CASCADE).
drop function public.get_leaderboard(date,integer,boolean);
create function public.get_leaderboard(
  p_date date default null, p_limit integer default 100, p_include_current_user boolean default true
) returns table (
  user_id uuid, rank_position integer, total_score numeric, tests_completed integer,
  new_words_added integer, accuracy_rate numeric, avg_difficulty numeric,
  is_current_user boolean, display_name text, email_masked text,
  test_count_score numeric, new_words_score numeric, accuracy_score numeric, difficulty_score numeric
)
language sql stable security definer set search_path='' as $$
  select l.user_id,l.rank_position,l.total_score,l.tests_completed,l.new_words_added,
    l.accuracy_rate,l.avg_difficulty,l.user_id=auth.uid(),
    coalesce(nullif(trim(p.username),''),m.masked),m.masked,
    l.test_count_score,l.new_words_score,l.accuracy_score,l.difficulty_score
  from public.leaderboards l
  join auth.users u on l.user_id=u.id
  left join public.user_profiles p on p.user_id=l.user_id
  cross join lateral (select left(u.email,3)||'****'||
    case when position('@' in u.email)>0 then substring(u.email from position('@' in u.email)) else '' end as masked) m
  where l.rank_date=least(p_date,(current_timestamp at time zone 'Asia/Shanghai')::date)
    and (not p_include_current_user or l.rank_position<=p_limit or l.user_id=auth.uid())
  order by l.rank_position
  limit p_limit+1000
$$;
revoke all on function public.get_leaderboard(date,integer,boolean) from public,anon;
grant execute on function public.get_leaderboard(date,integer,boolean) to authenticated,service_role;

-- Before the new frontend ships, existing ADD WORDS clients send planet_manual
-- but omit add_words_entry. Distinguish an omitted marker from an explicit
-- false (edits and planned forms) without treating imported words as manual.
alter table public.words alter column add_words_entry drop default,
                          alter column add_words_entry drop not null;

-- Verify the entire initial Custom batch, not a later edit or a retagged word.
-- The old default was false, so only the one-time repair admits pre-migration
-- false values. Credit existing, same-day first receipts only, never reinsert.
create function learning_private.credit_legacy_rank_batch(batch uuid, repairing boolean)
returns void language sql security invoker set search_path='' as $$
  with eligible as (
    select s.user_id, s.id, (min(w.created_at) at time zone 'Asia/Shanghai')::date as d
    from public.sessions s join public.words w on w.session_id=s.id
    where s.id=batch and s.library_tag='Custom' and not coalesce(s.deleted,false)
      and s.word_count>0 and s.target_count>=s.word_count
    group by s.user_id,s.id,s.word_count,s.created_at
    having count(*)=s.word_count and count(distinct w.created_at)=1
      and min(w.created_at)>=s.created_at
      and bool_and(w.user_id=s.user_id and w.planet_manual and not coalesce(w.deleted,false)
        and coalesce(w.tags=array['Custom']::text[],false)
        and (w.add_words_entry is null or (repairing and w.add_words_entry=false)))
      and not bool_and(w.meaning_options @? '$[*].wordFamily.headword')
  )
  update monster_planet_private.manual_words m set leaderboard_day=e.d
    from eligible e join public.words w on w.session_id=e.id
    where e.d>=date '2026-12-24' and m.user_id=e.user_id and m.leaderboard_day is null
      and m.earned_on=e.d
      and m.word_key=monster_planet_private.word_key(w.text,coalesce(nullif(trim(w.language),''),'en'));
$$;
revoke all on function learning_private.credit_legacy_rank_batch(uuid,boolean) from public,anon,authenticated;

create or replace function learning_private.refresh_added_word_rankings() returns trigger
language plpgsql security definer set search_path='' as $$
declare d date; batch uuid;
begin
  for batch in select distinct w.session_id from inserted_words w
    where w.planet_manual and w.add_words_entry is null and w.session_id is not null
  loop
    perform learning_private.credit_legacy_rank_batch(batch,false);
  end loop;
  for d in
    select distinct (least(w.created_at,statement_timestamp()) at time zone 'Asia/Shanghai')::date
    from inserted_words w where w.add_words_entry is not false and w.planet_manual order by 1
  loop
    perform public.calculate_daily_leaderboard(d);
  end loop;
  return null;
end $$;
revoke all on function learning_private.refresh_added_word_rankings() from public,anon,authenticated;

-- Rebuild derived ranks only. Test events, practice points and wallet/planet
-- rewards stay untouched. No historical scoring change before the regression.
do $repair$
declare batch uuid; d date;
begin
  for batch in select distinct w.session_id from public.words w
    where w.created_at>=timestamptz '2026-12-24 00:00+08' and w.planet_manual
      and w.add_words_entry=false and w.session_id is not null
  loop
    perform learning_private.credit_legacy_rank_batch(batch,true);
  end loop;
  -- Seed closed days still represented by word snapshots. For words studied
  -- again since then, restore the daily averages by replaying the event log.
  with snapshots as (
    select w.user_id,(w.last_tested at time zone 'Asia/Shanghai')::date as d,
      avg(w.error_count::numeric) as average
    from public.words w where w.tested and not coalesce(w.deleted,false)
      and w.last_tested>=timestamptz '2026-12-24 00:00+08'
    group by 1,2
  )
  update public.leaderboards l set avg_difficulty=s.average
    from snapshots s where l.rank_date=s.d and l.user_id=s.user_id
      and l.tests_completed>0 and l.avg_difficulty=0 and s.average>0;
  for d in
    select date from public.daily_stats where date>=date '2026-12-24'
    union select leaderboard_day from monster_planet_private.manual_words where leaderboard_day>=date '2026-12-24'
    order by 1
  loop
    perform public.calculate_daily_leaderboard(d);
  end loop;
end $repair$;
notify pgrst,'reload schema';
commit;

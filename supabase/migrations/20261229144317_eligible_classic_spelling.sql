-- Keep the complete practice record for accuracy and review. Only a spelling
-- produced without the answer on screen earns classic test credit.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- No historical UPDATE, backfill or ranking sweep. Even after a late upload,
-- earlier Shanghai days must continue to use their original calculation.
create table learning_private.classic_credit_policy (
  started_on date primary key
);
alter table learning_private.classic_credit_policy enable row level security;
revoke all on learning_private.classic_credit_policy from public, anon, authenticated;
insert into learning_private.classic_credit_policy values ((statement_timestamp() at time zone 'Asia/Shanghai')::date);

alter table public.daily_stats add column revealed_count integer not null default 0;
alter table learning_private.test_events
  add column eligible_word_ids uuid[],
  add column eligible_error_counts numeric[],
  add column difficulty_credit numeric[],
  add column reported_points numeric;
create index test_event_spelling_day on learning_private.test_events(record_date,user_id)
  where cardinality(eligible_word_ids)>0;

-- Keep the wallet transaction, locking and idempotency in exactly one place.
-- Quiz awards must be derived from a saved test, never a separate client call.
alter function public.award_game_coins(text,text,integer) set schema learning_private;
revoke all on function learning_private.award_game_coins(text,text,integer) from public,anon,authenticated,service_role;
create function public.award_game_coins(p_type text,p_reference text,p_delta integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if p_type is null or p_type not in ('puzzle_score','word_strike_score') then
    return jsonb_build_object('error','invalid_type');
  end if;
  return learning_private.award_game_coins(p_type,p_reference,p_delta);
end $$;
revoke all on function public.award_game_coins(text,text,integer) from public,anon;
grant execute on function public.award_game_coins(text,text,integer) to authenticated;

-- Preserve the original calculator for late events from a closed, pre-release day.
alter function public.calculate_daily_leaderboard(date) set schema learning_private;
revoke all on function learning_private.calculate_daily_leaderboard(date) from public,anon,authenticated,service_role;

create or replace function public.calculate_daily_leaderboard(p_date date default null)
returns table(users_processed bigint, calculation_timestamp timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  day_key date := least(coalesce(p_date,today),today);
  rollout date := (select started_on from learning_private.classic_credit_policy);
  minimum_words integer;
begin
  if day_key < rollout then
    return query select * from learning_private.calculate_daily_leaderboard(day_key);
    return;
  end if;
  perform pg_advisory_xact_lock(192804, day_key - date '2000-01-01');

  select coalesce((select minimum_count from learning_private.dictation_rank_threshold
    where effective_from<=day_key order by effective_from desc limit 1),10) into minimum_words;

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
  ), first_correct as (
    -- One difficulty sample per word per day. A subsequent reveal never
    -- updates it. Multiple valid rounds still contribute their full volume.
    select distinct on (e.user_id,w.word_id) e.user_id,w.word_id,w.errors
    from learning_private.test_events e
    cross join lateral unnest(e.eligible_word_ids,e.difficulty_credit) w(word_id,errors)
    where e.record_date=day_key and cardinality(e.eligible_word_ids)>0
    order by e.user_id,w.word_id,e.occurred_at,e.event_id
  ), tested_words as (
    select user_id,avg(errors) as average from first_correct group by user_id
  ), eligibility as (
    -- A classic answer that did not reveal the spelling is always correct,
    -- including a self-correction or a word completed with a clue.
    select t.user_id, t.total_count, t.correct_count, t.total_points,
      t.correct_count - coalesce(d.correct,0) >= minimum_words as qualified,
      t.correct_count - coalesce(d.correct,0) + coalesce(d.tested,0) as effective_count,
      d.tested as dialogue_count, d.correct as dialogue_correct, d.points as dialogue_points, d.extra
    from public.daily_stats t left join dialogue d using(user_id)
    where t.date=day_key
  ), inputs as (
    select coalesce(t.user_id,a.user_id) as uid,coalesce(a.added,0) as added,
      coalesce(case when qualified then effective_count else dialogue_count end,0) as tested,
      coalesce(case when qualified then total_count else dialogue_count end,0) as attempts,
      coalesce(case when qualified then correct_count else dialogue_correct end,0) as correct,
      coalesce(case when qualified then total_points else dialogue_points end,0)>0
        and coalesce(case when qualified then effective_count else dialogue_count end,0)>0 as credited,
      t.qualified,coalesce(t.extra,0) as extra
    from eligibility t full join additions a using(user_id)
  ), transition as (
    -- A deployment can happen mid-day. Keep an already posted classic
    -- result in the ordering until the learner qualifies under the new rule.
    -- Never grant that exception to a new entrant, dialogue or manual entry.
    select l.* from public.leaderboards l
    join eligibility t on t.user_id=l.user_id
    where day_key=rollout and l.rank_date=day_key and not t.qualified
      and l.tests_completed>coalesce(t.dialogue_count,0)
  ), metrics as (
    select i.*,
      -- Keep the actual accuracy denominator. Removing mistakes here would
      -- grant every qualifying classic test a perfect accuracy bonus.
      least(1,greatest(0,i.correct::numeric/nullif(i.attempts,0))) as accuracy,
      case when i.credited and i.qualified then coalesce(w.average,prev.avg_difficulty,0) else 0 end as difficulty
    from inputs i left join tested_words w on w.user_id=i.uid
    left join public.leaderboards prev on day_key=rollout and prev.rank_date=day_key and prev.user_id=i.uid
    where (i.credited or i.added>0) and not exists(select from transition x where x.user_id=i.uid)
  ), components as (
    select *,
      case when credited then least(tested+extra,100)*2.5 else 0 end as question_points,
      least(added,20)*10 as word_points,
      case when credited then round(accuracy*300,2) else 0 end as accuracy_points,
      round(least(difficulty,3)*250/3,2) as difficulty_points
    from metrics
  ), totals as (
    select uid,tested,added,accuracy,difficulty,question_points,word_points,accuracy_points,difficulty_points,
      question_points+word_points+accuracy_points+difficulty_points as score
    from components
    union all
    select l.user_id,l.tests_completed,coalesce(a.added,l.new_words_added),l.accuracy_rate,l.avg_difficulty,
      l.test_count_score,least(coalesce(a.added,l.new_words_added),20)*10,l.accuracy_score,l.difficulty_score,
      l.total_score-l.new_words_score+least(coalesce(a.added,l.new_words_added),20)*10
    from transition l left join additions a on a.user_id=l.user_id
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

grant execute on function public.calculate_daily_leaderboard(date) to service_role;


create or replace function learning_private.get_my_daily_dictation_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  learner uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  dialogue_correct bigint;
  rounds jsonb;
begin
  if learner is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select coalesce(sum(correct_count) filter (where is_dialogue),0),
         coalesce(jsonb_object_agg(event_id,correct_count) filter (where not is_dialogue),'{}'::jsonb)
    into dialogue_correct,rounds
    from (
      select event_id,correct_count,
        (event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%') as is_dialogue
      from learning_private.test_events
      where user_id=learner and record_date=today
    ) events;

  -- Older clients may have contributed to daily_stats without an event ID.
  return jsonb_build_object('user_id',learner,'day',today,'rounds',rounds,
    'total',coalesce((select greatest(correct_count-dialogue_correct,0) from public.daily_stats
                      where user_id=learner and date=today),0));
end $$;

create function learning_private.settle_test_event_v2(p_event_id text,p_occurred_at timestamptz,
  p_test_count integer,p_correct_count integer,p_points numeric,p_expected_user_id uuid,
  p_eligible_word_ids uuid[],p_eligible_error_counts numeric[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_dialogue boolean := p_event_id like 'dialogue:cloze:%' or p_event_id like 'dialogue:dictation:%';
  v_classic_v2 boolean := p_eligible_word_ids is not null;
  v_effective integer; v_points numeric := p_points; v_difficulty numeric[];
  v_user uuid:=auth.uid(); v_date date; v_existing learning_private.test_events;
  v_inserted text; v_stats public.daily_stats; v_unique bigint; v_coins integer:=0; v_award jsonb;
begin
  if v_user is null or p_expected_user_id is null or v_user is distinct from p_expected_user_id then
    raise exception 'Test event account mismatch' using errcode='42501';
  end if;
  if coalesce(length(p_event_id),0) not between 1 and 240 or p_occurred_at is null
    or not isfinite(p_occurred_at) or p_occurred_at <= '1970-01-01'::timestamptz
    or p_occurred_at>clock_timestamp()+interval '5 minutes'
    or p_test_count is null or p_test_count not between 1 and 10000
    or p_correct_count is null or p_correct_count not between 0 and p_test_count
    or p_points is null or p_points not between 0 and 1000000 then
    raise exception 'Invalid test event' using errcode='22023';
  end if;
  v_date:=(p_occurred_at at time zone 'Asia/Shanghai')::date;
  v_effective := p_test_count;
  if v_classic_v2 then
    if v_dialogue or p_eligible_error_counts is null
       or cardinality(p_eligible_word_ids) <> p_correct_count
       or cardinality(p_eligible_error_counts) <> p_correct_count
       or coalesce(array_ndims(p_eligible_word_ids),1) <> 1
       or coalesce(array_ndims(p_eligible_error_counts),1) <> 1
       or (select count(distinct id) from unnest(p_eligible_word_ids) as ids(id)) <> p_correct_count
       or exists(select from unnest(p_eligible_error_counts) as counts(n) where n is null or n not between 0 and 1000000)
    then raise exception 'Invalid eligible spellings' using errcode='22023'; end if;
    v_effective := p_correct_count;
    v_points := least(p_points,3::numeric * v_effective);
  elsif not v_dialogue and v_date >= (select started_on from learning_private.classic_credit_policy) then
    -- An older client has no per-word times. Bound the volume and remove
    -- the time component on mixed rounds rather than reward a reveal.
    v_effective := p_correct_count;
    if v_effective < p_test_count then
      -- A correct response is worth either 1.32 or 2.64 before the time
      -- component. Recover the smallest possible base in those increments.
      v_points := least(p_points,2.64 * v_effective,
        greatest(1.32 * v_effective,ceil((p_points - 0.36 * p_test_count)/1.32)*1.32));
    end if;
  end if;

  insert into learning_private.test_events(user_id,event_id,occurred_at,record_date,test_count,correct_count,points,
    reported_points,eligible_word_ids,eligible_error_counts)
    values(v_user,p_event_id,p_occurred_at,v_date,p_test_count,p_correct_count,v_points,
      p_points,p_eligible_word_ids,p_eligible_error_counts)
    on conflict do nothing returning event_id into v_inserted;
  if v_inserted is null then
    select e.* into v_existing from learning_private.test_events e where e.user_id=v_user and e.event_id=p_event_id;
    if v_existing.occurred_at is distinct from p_occurred_at or v_existing.test_count is distinct from p_test_count
      or v_existing.correct_count is distinct from p_correct_count or coalesce(v_existing.reported_points,v_existing.points) is distinct from p_points
      or (v_classic_v2 and v_existing.eligible_word_ids is not null and
        (v_existing.eligible_word_ids is distinct from p_eligible_word_ids
        or v_existing.eligible_error_counts is distinct from p_eligible_error_counts)) then
      raise exception 'Event id reused with different content' using errcode='22023';
    end if;
  else
    if not v_classic_v2 and p_event_id like 'classic-v2-%' then
      raise exception 'This test requires the classic v2 payload' using errcode='22023';
    end if;
    if v_classic_v2 and v_effective>0 then
      -- Word events and round receipts can arrive in either order. If an
      -- answer already exists, it must agree with this round's credited IDs.
      if exists (
        select from learning_private.word_events e
        where e.user_id=v_user and e.word_id=any(p_eligible_word_ids)
          and split_part(e.event_id,':',1)=p_event_id
          and e.payload->>'kind'='answer' and e.payload->>'outcome'='incorrect'
      ) then raise exception 'Revealed spelling cannot earn credit' using errcode='22023'; end if;
      -- Check ownership and cap snapshots at the stored error count. Exclude
      -- this day's earlier misses: revealing then retesting must not manufacture
      -- a difficulty bonus. Later changes cannot rewrite a completed test.
      select array_agg(least(coalesce(w.error_count,0),greatest(0,s.errors - (
          select count(*) from learning_private.word_events e
          where e.user_id=v_user and e.word_id=w.id
            and e.occurred_at >= extract(epoch from (v_date::timestamp at time zone 'Asia/Shanghai'))*1000
            and e.occurred_at <= extract(epoch from p_occurred_at)*1000
            and e.payload->>'kind'='answer' and e.payload->>'outcome'='incorrect'
        ))) order by s.ord)
        into v_difficulty
        from unnest(p_eligible_word_ids,p_eligible_error_counts) with ordinality s(id,errors,ord)
        join public.words w on w.id=s.id and w.user_id=v_user;
      if coalesce(cardinality(v_difficulty),0)<>v_effective then
        raise exception 'Word unavailable' using errcode='42501';
      end if;
      update learning_private.test_events set difficulty_credit=v_difficulty
        where user_id=v_user and event_id=p_event_id;
    end if;

    -- Serialize with other new clients and lock the canonical aggregate before
    -- adding its immutable detail. Keep legacy reports reading the same tables.
    insert into public.daily_stats(user_id,date,total_count,correct_count,total_points,is_frozen)
      values(v_user,v_date,0,0,0,v_date<(now() at time zone 'Asia/Shanghai')::date) on conflict(user_id,date) do nothing;
    perform 1 from public.daily_stats ds where ds.user_id=v_user and ds.date=v_date for update;
    insert into public.daily_test_records(user_id,test_date,test_count,correct_count,points,timezone_offset,created_at)
      values(v_user,v_date,p_test_count,p_correct_count,v_points,8,p_occurred_at);
    update public.daily_stats set total_count=coalesce(total_count,0)+p_test_count,
      correct_count=coalesce(correct_count,0)+p_correct_count,total_points=coalesce(total_points,0)+v_points,
      revealed_count=revealed_count+(p_test_count-v_effective),
      version=coalesce(version,0)+1,updated_at=now()
      where user_id=v_user and date=v_date;
    -- Only eligible volume earns coins. Accuracy still uses the original test.
    v_coins:=round((least(v_effective::numeric/100,1)*250+p_correct_count::numeric/p_test_count*300)/100)::integer;
    if v_coins>0 then
      v_award:=learning_private.award_game_coins('quiz_score',p_event_id,v_coins);
      if v_award is null or v_award ? 'error' then raise exception 'Coin award failed; event rolled back'; end if;
      if (v_award->>'awarded')::boolean is distinct from true then v_coins:=0; end if;
    end if;
    perform public.calculate_daily_leaderboard(v_date);
  end if;
  select ds.* into v_stats from public.daily_stats ds where ds.user_id=v_user and ds.date=v_date;
  if not found then raise exception 'Test event has no aggregate receipt' using errcode='40001'; end if;
  -- The event ledger is authoritative for cross-day reviews. Include historical
  -- legacy words as a compatibility fallback without double counting word ids.
  select count(*) into v_unique from (
    select e.word_id from learning_private.word_events e where e.user_id=v_user
      and (to_timestamp(e.occurred_at::double precision/1000) at time zone 'Asia/Shanghai')::date=v_date
    union select w.id from public.words w where w.user_id=v_user and not coalesce(w.deleted,false)
      and (w.last_tested at time zone 'Asia/Shanghai')::date=v_date
  ) reviewed;
  return jsonb_build_object('event_id',p_event_id,'record_date',v_date,'synced_date',v_date,
    'total_tests',v_stats.total_count,'correct_tests',v_stats.correct_count,'total_points',v_stats.total_points,
    'unique_words',v_unique,'version',v_stats.version,'conflict_detected',false,
    'already_recorded',v_inserted is null,'coins_awarded',v_coins);
end;
$$;

revoke all on function learning_private.settle_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])
  from public,anon,authenticated,service_role;

create or replace function learning_private.record_test_event_v1(p_event_id text,p_occurred_at timestamptz,
  p_test_count integer,p_correct_count integer,p_points numeric,p_expected_user_id uuid) returns jsonb
language sql security definer set search_path='' as $$
  select learning_private.settle_test_event_v2(p_event_id,p_occurred_at,p_test_count,p_correct_count,
    p_points,p_expected_user_id,null,null)
$$;

create function learning_private.record_classic_test_event_v2(p_event_id text,p_occurred_at timestamptz,
  p_test_count integer,p_correct_count integer,p_points numeric,p_expected_user_id uuid,
  p_eligible_word_ids uuid[],p_eligible_error_counts numeric[]) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if p_eligible_word_ids is null then raise exception 'Missing eligible spellings' using errcode='22023'; end if;
  return learning_private.settle_test_event_v2(p_event_id,p_occurred_at,p_test_count,p_correct_count,
    p_points,p_expected_user_id,p_eligible_word_ids,p_eligible_error_counts);
end $$;

create function public.record_classic_test_event_v2(p_event_id text,p_occurred_at timestamptz,
  p_test_count integer,p_correct_count integer,p_points numeric,p_expected_user_id uuid,
  p_eligible_word_ids uuid[],p_eligible_error_counts numeric[]) returns jsonb
language sql security invoker set search_path='' as $$
  select learning_private.record_classic_test_event_v2(p_event_id,p_occurred_at,p_test_count,p_correct_count,
    p_points,p_expected_user_id,p_eligible_word_ids,p_eligible_error_counts)
$$;
revoke all on function learning_private.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])
  from public,anon,authenticated,service_role;
revoke all on function public.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])
  from public,anon,authenticated,service_role;
grant execute on function learning_private.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[]) to authenticated;
grant execute on function public.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[]) to authenticated;

notify pgrst,'reload schema';
commit;

-- Requires a disposable local database with the app schema and migration.
begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  batch uuid := gen_random_uuid(); imported uuid := gen_random_uuid();
  dialogue_batch uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid(); excluded uuid := gen_random_uuid();
  d date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  at_time timestamptz := statement_timestamp();
  event text := 'dialogue:cloze:' || gen_random_uuid()::text;
  receipt jsonb;
  rollout date;
begin
  if current_setting('vocab.isolated_fixture',true) is distinct from 'on' or inet_server_addr() is not null then
    raise exception 'Run only on an isolated local fixture';
  end if;
  if has_function_privilege('authenticated','public.calculate_daily_leaderboard(date)','execute')
    or has_table_privilege('authenticated','learning_private.dictation_rank_threshold','update')
    or has_function_privilege('anon','learning_private.refresh_added_word_rankings()','execute')
    or has_function_privilege('authenticated','learning_private.credit_legacy_rank_batch(uuid,boolean)','execute')
    or has_function_privilege('anon','public.get_leaderboard(date,integer,boolean)','execute')
    or not has_function_privilege('authenticated','public.get_leaderboard(date,integer,boolean)','execute') then
    raise exception 'Leaderboard writes must stay private';
  end if;
  insert into auth.users(id,email) values(a,'one@example.invalid'),(b,'two@example.invalid'),(c,'three@example.invalid'),
    (learner,'short@example.invalid');
  select min(effective_from) into rollout from learning_private.dictation_rank_threshold;
  if rollout is null or rollout>d then raise exception 'No active rank threshold'; end if;
  insert into public.sessions(id,user_id,library_tag) values(batch,a,'Custom'),(imported,c,'CET-4'),(dialogue_batch,b,'CET-4');
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry) values
    (c,imported,'read','{CET-4}',false,false),
    (c,imported,'store','{Custom}',true,true),
    (a,batch,'edited','{Custom}',true,false);
  if exists(select from public.leaderboards where user_id in (a,c)) then raise exception 'Import/edit wrongly counted'; end if;

  perform set_config('request.jwt.claim.sub',a::text,true);
  if public.get_my_daily_dictation_v1() is distinct from
    jsonb_build_object('user_id',a,'day',d,'total',0,'rounds','{}'::jsonb)
    then raise exception 'A day without tests must start empty'; end if;
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry)
    values(a,batch,'take','{Custom}',true,true);
  if not exists(select from public.get_leaderboard(d,100,true)
    where user_id=a and tests_completed=0 and total_score=10 and new_words_added=1 and is_current_user
      and new_words_score=10 and accuracy_score=0 and difficulty_score=0 and test_count_score=0)
    or exists(select from public.daily_stats where user_id=a) then raise exception 'Add-only entry failed'; end if;

  -- No second reward on re-entry, even after deletion. A later library tag cannot change the original receipt.
  update public.words set deleted=true where user_id=a and text='take';
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry)
    values(a,batch,'TAKE','{Custom}',true,true);

  -- Yesterday's ten cannot qualify today's nine. Short rounds still keep their
  -- raw score and existing wallet reward, even if the upload is retried.
  perform set_config('request.jwt.claim.sub',learner::text,true);
  perform public.record_test_event_v1('closed',
    (d::timestamp at time zone 'Asia/Shanghai') - interval '1 second',10,10,25.08,learner);
  receipt := public.record_test_event_v1('nine',at_time,9,9,23.54,learner);
  if not (receipt @> '{"total_tests":9,"correct_tests":9,"total_points":23.54,"coins_awarded":3,"already_recorded":false}')
    or not exists(select from public.get_leaderboard(d-1) where user_id=learner and total_score=325)
    or exists(select from public.get_leaderboard(d) where user_id=learner)
    then raise exception 'Nine words must earn points and coins without ranking: %',receipt; end if;
  receipt := public.record_test_event_v1('nine',at_time,9,9,23.54,learner);
  if not (receipt @> '{"total_tests":9,"coins_awarded":0,"already_recorded":true}')
    or not exists(select from public.daily_stats where user_id=learner and date=d and total_count=9
      and correct_count=9 and total_points=23.54)
    or (select count(*) from public.daily_test_records where user_id=learner and test_date=d)<>1
    or (select count(*) from public.coin_transactions where user_id=learner and type='quiz_score'
      and reference='nine' and delta=3)<>1
    or exists(select from public.leaderboards where user_id=learner and rank_date=d)
    then raise exception 'Retry duplicated a short round or unlocked a rank'; end if;
  if public.get_my_daily_dictation_v1() is distinct from
    jsonb_build_object('user_id',learner,'day',d,'total',9,'rounds','{"nine":9}'::jsonb)
    then raise exception 'Short tests must show progress before ranking'; end if;

  perform set_config('request.jwt.claim.sub',b::text,true);
  -- A delayed upload from before rollout keeps the original one-word rule.
  perform public.record_test_event_v1('legacy-short',
    (rollout::timestamp at time zone 'Asia/Shanghai') - interval '1 second',1,1,2.87,b);
  if not exists(select from public.get_leaderboard(rollout-1) where user_id=b and total_score=302.5)
    then raise exception 'Previous-day short rank was retroactively removed'; end if;
  perform public.record_test_event_v1('classic',at_time,1,1,2.87,b);
  if exists(select from public.get_leaderboard(d) where user_id in (learner,b))
    then raise exception 'Different accounts must not combine their nine and one'; end if;
  -- Refreshing today's standings leaves the prior day's short-round score intact.
  perform public.calculate_daily_leaderboard(d);
  if not exists(select from public.get_leaderboard(rollout-1) where user_id=b and total_score=302.5)
    or exists(select from public.leaderboards where user_id=b and rank_date=d)
    then raise exception 'Refresh changed a prior rank or admitted a short test'; end if;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  perform public.record_test_event_v1('tenth',at_time,1,1,2.87,learner);
  receipt := public.record_test_event_v1('tenth',at_time,1,1,2.87,learner);
  if not (receipt @> '{"total_tests":10,"correct_tests":10,"total_points":26.41,"coins_awarded":0,"already_recorded":true}')
    or not exists(select from public.get_leaderboard(d) where user_id=learner and tests_completed=10
      and test_count_score=25 and accuracy_score=300 and total_score=325)
    or exists(select from public.get_leaderboard(d) where user_id=b)
    then raise exception 'Exactly ten must rank all ten once and only for the right user'; end if;

  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.record_test_event_v1(event,at_time,1,1,3.60,b);
  receipt := public.record_test_event_v1(event,at_time,1,1,3.60,b);
  if not (receipt->>'already_recorded')::boolean then raise exception 'Retry not detected'; end if;
  perform public.record_test_event_v1('dialogue:dictation:' || gen_random_uuid()::text,at_time,1,1,4.80,b);
  -- Only 3 cloze + 4 dialogue dictation points qualify so far.
  if not exists(select from public.get_leaderboard(d,100,true) where user_id=b and tests_completed=2
    and test_count_score=7 and accuracy_score=300 and total_score=307
    and rank_position < (select rank_position from public.leaderboards where user_id=a and rank_date=d)) then
    raise exception 'Test points, rank or idempotence failed'; end if;
  if not exists(select from public.daily_stats where user_id=b and date=d and total_points=11.27)
    then raise exception 'Changed raw quiz score'; end if;
  insert into public.words(user_id,session_id,text,tested,last_tested,error_count)
    values(b,dialogue_batch,'practice',true,at_time,0.12);
  perform public.record_test_event_v1('eight-more',at_time,8,4,11.50,b);
  if not exists(select from public.get_leaderboard(d) where user_id=b and tests_completed=2
    and test_count_score=7 and accuracy_score=300 and difficulty_score=0 and total_score=307)
    then raise exception 'Nine ordinary words changed the independent dialogue rank'; end if;

  perform set_config('request.jwt.claim.sub',c::text,true);
  perform public.record_test_event_v1('no-credit',at_time,10,0,0,c);
  if exists(select from public.leaderboards where user_id=c) then raise exception 'Zero points wrongly qualified'; end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.record_test_event_v1('mixed',at_time,1,1,2.25,a);
  if not exists(select from public.get_leaderboard(d) where user_id=a and total_score=10 and new_words_added=1
    and tests_completed=0 and test_count_score=0 and accuracy_score=0 and difficulty_score=0)
    then raise exception 'One ordinary word changed the independent manual word rank'; end if;
  perform public.record_test_event_v1('mixed-nine',at_time,9,9,22.5,a);
  if not exists(select from public.get_leaderboard(d) where user_id=a and total_score=335 and new_words_added=1) then
    raise exception 'Mixed total or dedup failed'; end if;
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry)
    select a,batch,'term'||n,'{Custom}'::text[],true,true from generate_series(1,22) n;
  if not exists(select from public.leaderboards where user_id=a and total_score=525 and new_words_added=23
    and new_words_score=200 and tests_completed=10) then raise exception 'Word cap failed'; end if;
  -- Offline uploads keep their practice day, including across Shanghai midnight.
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry,created_at)
    values(a,batch,'offline','{Custom}',true,true,(d::timestamp at time zone 'Asia/Shanghai') - interval '1 second');
  if not exists(select from monster_planet_private.manual_words where user_id=a and word_key='en:offline'
       and earned_on=d and leaderboard_day=d-1)
    or not exists(select from public.leaderboards where user_id=a and rank_date=d and new_words_added=23)
    or (d-1 >= date '2026-12-24' and not exists(select from public.leaderboards where user_id=a
       and rank_date=d-1 and total_score=10)) then raise exception 'Offline day failed'; end if;
  -- Regression: the 25.08 typing score must never replace the 325-point
  -- question/accuracy subtotal or suppress the difficulty component.
  if d-1 >= date '2026-12-24' then
    if not exists(select from public.get_leaderboard(d-1) where user_id=learner and test_count_score=25
        and accuracy_score=300 and total_score=325) then raise exception 'Raw points used as total'; end if;
    perform set_config('request.jwt.claim.sub',c::text,true);
    update public.words set last_tested=at_time-interval '1 day',tested=true,error_count=0.12
      where user_id=c and text='read';
    perform public.record_test_event_v1('closed',at_time-interval '1 day',10,10,25.08,c);
    update public.words set last_tested=at_time,error_count=1.3 where user_id=c and text='read';
    perform public.calculate_daily_leaderboard(d-1);
    if not exists(select from public.get_leaderboard(d-1) where user_id=c and difficulty_score=10
        and total_score=335 and avg_difficulty=0.12) then raise exception 'Changed historical difficulty'; end if;
  end if;
  -- Old clients omit the flag. New clients can explicitly exclude planned forms.
  insert into public.sessions(id,user_id,library_tag,word_count,target_count)
    values(legacy,c,'Custom',2,2),(excluded,c,'Custom',1,1);
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry)
    values(c,excluded,'planned','{Custom}',true,false);
  insert into public.words(user_id,session_id,text,tags,planet_manual)
    values(c,legacy,'early','{Custom}',true),(c,legacy,'late','{Custom}',true);
  insert into public.words(user_id,session_id,text,tags,planet_manual)
    values(c,legacy,'edit','{Custom}',true);
  if not exists(select from public.get_leaderboard() where user_id=c and new_words_added=2
     and total_score=20 and difficulty_score=0 and accuracy_score=0)
    then raise exception 'Legacy batch, edit or zero-credit scoring failed'; end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.record_test_event_v1('many',at_time,125,100,270,b);
  -- 105 valid ordinary spellings and two dialogue questions reach the cap.
  -- A v1 event has no eligible IDs, so an unrelated tested word cannot raise difficulty.
  if not exists(select from public.get_leaderboard() where user_id=b and test_count_score=250
    and accuracy_score=236.03 and difficulty_score=0 and total_score=486.03 and tests_completed=107)
    then raise exception 'Cap or fractional score failed'; end if;
  if exists(select from public.get_leaderboard() where total_score is distinct from
    test_count_score+new_words_score+accuracy_score+difficulty_score)
    then raise exception 'Breakdown mismatch'; end if;
  insert into public.leaderboards(user_id,rank_date,rank_position,total_score,test_count_score,new_words_score,
    accuracy_score,difficulty_score,tests_completed,new_words_added,accuracy_rate,avg_difficulty)
    values(a,date '2026-12-23',1,560,110,200,250,0,44,20,0.8333,0);
  perform public.calculate_daily_leaderboard(date '2026-12-23');
  if not exists(select from public.leaderboards where user_id=a and rank_date=date '2026-12-23' and total_score=560)
    then raise exception 'Changed legacy ranking'; end if;

  -- Only the signed-in learner can read today's progress, even below the cutoff.
  if has_function_privilege('anon','public.get_my_daily_dictation_v1()','execute')
    or has_function_privilege('anon','learning_private.get_my_daily_dictation_v1()','execute')
    or (select prosecdef from pg_proc where oid='public.get_my_daily_dictation_v1()'::regprocedure)
    or not has_function_privilege('authenticated','learning_private.get_my_daily_dictation_v1()','execute')
    or not has_function_privilege('authenticated','public.get_my_daily_dictation_v1()','execute')
    then raise exception 'Daily dictation read permissions changed'; end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.record_test_event_v1('dialogue:dictation:zero',at_time,4,0,0,b);
  if public.get_my_daily_dictation_v1() is distinct from
    jsonb_build_object('user_id',b,'day',d,'total',105,'rounds','{"classic":1,"eight-more":4,"many":100}'::jsonb)
    then raise exception 'Dialogue or a previous day changed ordinary dictation progress'; end if;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  if public.get_my_daily_dictation_v1() is distinct from
    jsonb_build_object('user_id',learner,'day',d,'total',10,'rounds','{"nine":9,"tenth":1}'::jsonb)
    then raise exception 'A retry, another account or a previous day leaked into the round list'; end if;
  -- Legacy daily totals can include ordinary tests without matching event IDs.
  update public.daily_stats set total_count=total_count+2,correct_count=correct_count+2 where user_id=learner and date=d;
  if public.get_my_daily_dictation_v1() is distinct from
    jsonb_build_object('user_id',learner,'day',d,'total',12,'rounds','{"nine":9,"tenth":1}'::jsonb)
    then raise exception 'Daily progress lost pre-ledger completions'; end if;
end $$;
rollback;

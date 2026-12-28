-- Requires a disposable local database with the app schema and migration.
begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  batch uuid := gen_random_uuid(); imported uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid(); excluded uuid := gen_random_uuid();
  d date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  at_time timestamptz := statement_timestamp();
  event text := 'dialogue:cloze:' || gen_random_uuid()::text;
  receipt jsonb;
begin
  if current_setting('vocab.isolated_fixture',true) is distinct from 'on' or inet_server_addr() is not null then
    raise exception 'Run only on an isolated local fixture';
  end if;
  if has_function_privilege('authenticated','public.calculate_daily_leaderboard(date)','execute')
    or has_function_privilege('anon','learning_private.refresh_added_word_rankings()','execute')
    or has_function_privilege('authenticated','learning_private.credit_legacy_rank_batch(uuid,boolean)','execute')
    or has_function_privilege('anon','public.get_leaderboard(date,integer,boolean)','execute')
    or not has_function_privilege('authenticated','public.get_leaderboard(date,integer,boolean)','execute') then
    raise exception 'Leaderboard writes must stay private';
  end if;
  insert into auth.users(id,email) values(a,'one@example.invalid'),(b,'two@example.invalid'),(c,'three@example.invalid');
  insert into public.sessions(id,user_id,library_tag) values(batch,a,'Custom'),(imported,c,'CET-4');
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry) values
    (c,imported,'read','{CET-4}',false,false),
    (c,imported,'store','{Custom}',true,true),
    (a,batch,'edited','{Custom}',true,false);
  if exists(select from public.leaderboards where user_id in (a,c)) then raise exception 'Import/edit wrongly counted'; end if;

  perform set_config('request.jwt.claim.sub',a::text,true);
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
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.record_test_event_v1('classic',at_time,1,1,2.87,b);
  perform public.record_test_event_v1(event,at_time,1,1,3.60,b);
  receipt := public.record_test_event_v1(event,at_time,1,1,3.60,b);
  if not (receipt->>'already_recorded')::boolean then raise exception 'Retry not detected'; end if;
  perform public.record_test_event_v1('dialogue:dictation:' || gen_random_uuid()::text,at_time,1,1,4.80,b);
  -- 2.5 classic + 3 cloze + 4 dictation, with no second multiplier on quiz points.
  if not exists(select from public.get_leaderboard(d,100,true) where user_id=b and tests_completed=3
    and test_count_score=9.5 and accuracy_score=300 and total_score=309.5
    and rank_position < (select rank_position from public.leaderboards where user_id=a and rank_date=d)) then
    raise exception 'Test points, rank or idempotence failed'; end if;
  if not exists(select from public.daily_stats where user_id=b and date=d and total_points=11.27)
    then raise exception 'Changed raw quiz score'; end if;

  perform set_config('request.jwt.claim.sub',c::text,true);
  perform public.record_test_event_v1('no-credit',at_time,1,0,0,c);
  if exists(select from public.leaderboards where user_id=c) then raise exception 'Zero points wrongly qualified'; end if;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.record_test_event_v1('mixed',at_time,1,1,2.25,a);
  if not exists(select from public.leaderboards where user_id=a and total_score=312.5 and new_words_added=1) then
    raise exception 'Mixed total or dedup failed'; end if;
  insert into public.words(user_id,session_id,text,tags,planet_manual,add_words_entry)
    select a,batch,'term'||n,'{Custom}'::text[],true,true from generate_series(1,22) n;
  if not exists(select from public.leaderboards where user_id=a and total_score=502.5 and new_words_added=23
    and new_words_score=200 and tests_completed=1) then raise exception 'Word cap failed'; end if;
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
    perform set_config('request.jwt.claim.sub',b::text,true);
    perform public.record_test_event_v1('closed',at_time-interval '1 day',10,10,25.08,b);
    if not exists(select from public.get_leaderboard(d-1) where user_id=b and test_count_score=25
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
  perform public.record_test_event_v1('many',at_time,100,72,206.9,b);
  if not exists(select from public.get_leaderboard() where user_id=b and test_count_score=250
    and accuracy_score=218.45 and total_score=468.45 and tests_completed=103)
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
end $$;
rollback;

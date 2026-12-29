-- Synthetic users in a disposable Postgres fixture only. No data survives the test.
begin;
do $test$
declare
  learner uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid();
  d date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
  ts timestamptz:=statement_timestamp();
  ids uuid[]:=array(select gen_random_uuid() from generate_series(1,12));
  result jsonb; before_rank jsonb; n integer;
begin
  if current_setting('vocab.isolated_fixture',true) is distinct from 'on' or inet_server_addr() is not null then
    raise exception 'Use an isolated local database';
  end if;
  if has_function_privilege('anon','public.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])','execute')
     or has_function_privilege('authenticated','learning_private.award_game_coins(text,text,integer)','execute')
     or has_function_privilege('authenticated','learning_private.settle_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])','execute')
     or has_function_privilege('authenticated','public.calculate_daily_leaderboard(date)','execute')
     or not has_function_privilege('authenticated','public.record_classic_test_event_v2(text,timestamptz,integer,integer,numeric,uuid,uuid[],numeric[])','execute')
    then raise exception 'Unexpected grants'; end if;
  insert into auth.users(id) values(learner),(peer);
  insert into public.sessions(id,user_id,library_tag) values(batch,learner,'CET-4');
  insert into public.words(id,user_id,session_id,text,tested,last_tested,error_count)
    select ids[i],learner,batch,'word-'||i,true,ts,case when i>10 then 9 else 1 end from generate_series(1,12) i;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  -- Older dates keep the old rules even for a delayed upload.
  perform public.record_test_event_v1('previous',ts-interval '1 day',10,8,22,learner);
  select to_jsonb(l) into strict before_rank from public.leaderboards l where user_id=learner and rank_date=d-1;
  select balance into strict n from public.user_wallets where user_id=learner;

  -- A full round of copies gives no coins or volume, even with stale speed points.
  result:=public.record_classic_test_event_v2('classic-v2-none',ts,100,0,36,learner,'{}','{}');
  if not (result @> '{"correct_tests":0,"total_tests":100,"coins_awarded":0,"total_points":0}')
    or public.get_my_daily_dictation_v1() is distinct from
       jsonb_build_object('user_id',learner,'day',d,'total',0,'rounds','{"classic-v2-none":0}'::jsonb)
    or exists(select from public.leaderboards where user_id=learner and rank_date=d)
    or not exists(select from public.daily_stats where user_id=learner and date=d and revealed_count=100)
    or (select balance from public.user_wallets where user_id=learner)<>n
    then raise exception 'All-copy test granted credit: %',result; end if;
  if not (public.award_game_coins('quiz_score','classic-v2-none',3) ? 'error')
    then raise exception 'Quiz could be paid separately'; end if;

  -- Old browser tabs must leave new items for the v2 queue.
  begin
    perform public.record_test_event_v1('classic-v2-nine',ts,10,9,25,learner);
    raise exception 'v2 item downgraded';
  exception when invalid_parameter_value then null; end;
  result:=public.record_classic_test_event_v2('classic-v2-nine',ts,10,9,25,learner,ids[1:9],array_fill(1.0,array[9]));
  if not (result @> '{"coins_awarded":3,"correct_tests":9,"total_tests":110,"total_points":25}')
    or (public.get_my_daily_dictation_v1()->>'total')::integer<>9
    or exists(select from public.leaderboards where user_id=learner and rank_date=d)
    then raise exception 'Nine correct and one reveal must not rank: %',result; end if;
  result:=public.record_classic_test_event_v2('classic-v2-ten',ts,1,1,3,learner,ids[10:10],array[1]);
  if not (result @> '{"coins_awarded":3,"correct_tests":10,"total_tests":111,"total_points":28}')
    or (public.get_my_daily_dictation_v1()->>'total')::integer<>10
    or not exists(select from public.leaderboards where user_id=learner and rank_date=d
        and tests_completed=10 and test_count_score=25 and accuracy_score=27.03 and difficulty_score=83.33)
    then raise exception 'Eligible count, difficulty or original accuracy wrong: %',result; end if;
  -- Repeated queue receipts cannot modify the original event, tally or wallet.
  result:=public.record_classic_test_event_v2('classic-v2-ten',ts,1,1,3,learner,ids[10:10],array[1]);
  if not (result @> '{"already_recorded":true,"coins_awarded":0,"total_tests":111}')
     or not (public.record_test_event_v1('classic-v2-ten',ts,1,1,3,learner) @> '{"already_recorded":true,"coins_awarded":0}')
     or (select balance from public.user_wallets where user_id=learner)<>n+6
    then raise exception 'Repeat payment'; end if;
  begin
    perform public.record_classic_test_event_v2('classic-v2-ten',ts,1,1,3,learner,ids[10:10],array[3]);
    raise exception 'Mutated difficulty accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_classic_test_event_v2('mismatch',ts,10,0,0,learner,ids[1:1],array[1]);
    raise exception 'Wrong number of eligible IDs accepted';
  exception when invalid_parameter_value then null; end;
  -- A later reveal, including on a word answered correctly earlier today,
  -- cannot inflate a previous difficulty sample or increase test volume.
  update public.words set error_count=error_count+1 where id=ids[1];
  perform public.record_classic_test_event_v2('classic-v2-later',ts,1,0,0,learner,'{}','{}');
  if not exists(select from public.leaderboards where user_id=learner and rank_date=d
        and tests_completed=10 and test_count_score=25 and difficulty_score=83.33)
     or before_rank is distinct from (select to_jsonb(l) from public.leaderboards l where user_id=learner and rank_date=d-1)
    then raise exception 'Late error inflated difficulty or altered history'; end if;

  -- A first valid re-test is allowed, but the earlier reveal cannot earn
  -- difficulty. Here the word event arrived before the word projection.
  perform public.append_learning_events_v1(jsonb_build_array(jsonb_build_object(
    'word_id',ids[11],'event_id','classic-v2-wrong:0:'||ids[11]::text,'kind','answer',
    'outcome','incorrect','occurred_at',floor(extract(epoch from ts)*1000),'error_delta',1,'score',0)));
  begin
    perform public.record_classic_test_event_v2('classic-v2-wrong',ts,1,1,3,learner,ids[11:11],array[9]);
    raise exception 'Accepted credit for known revealed spelling';
  exception when invalid_parameter_value then null; end;
  perform public.record_classic_test_event_v2('classic-v2-wrong',ts,1,0,0,learner,'{}','{}');
  perform public.record_classic_test_event_v2('classic-v2-recall',ts,1,1,3,learner,ids[11:11],array[10]);
  if not exists(select from learning_private.test_events where user_id=learner and event_id='classic-v2-recall'
      and difficulty_credit=array[9]::numeric[])
    then raise exception 'Same-day reveal counted towards difficulty or penalized the old baseline'; end if;

  perform set_config('request.jwt.claim.sub',peer::text,true);
  begin
    perform public.record_classic_test_event_v2('wrong-user',ts,1,1,3,peer,ids[1:1],array[1]);
    raise exception 'Accepted foreign word';
  exception when insufficient_privilege then null; end;
  result:=public.record_test_event_v1('old-label',ts,100,0,36,peer);
  if not (result @> '{"coins_awarded":0,"total_points":0}')
     or (public.get_my_daily_dictation_v1()->>'total')::integer<>0
     or exists(select from public.leaderboards where user_id=peer)
    then raise exception 'Legacy reveal granted credit'; end if;
  result:=public.record_test_event_v1('old-mixed',ts,20,1,2.64,peer);
  if (result->>'total_points')::numeric<1.32 or (result->>'coins_awarded')::int<>0
    then raise exception 'Legacy mixed test lost all credit or earned volume coins'; end if;
  if not (public.award_game_coins('puzzle_score','game',2) @> '{"awarded":true}')
    then raise exception 'Unrelated game reward changed'; end if;
end $test$;
rollback;

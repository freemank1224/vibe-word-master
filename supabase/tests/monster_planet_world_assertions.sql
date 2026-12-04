-- Run on a disposable database after installing the project migration and fixture.
do $$
declare
  a uuid:='11000000-0000-4000-8000-000000000001';
  b uuid:='11000000-0000-4000-8000-000000000002';
  word uuid:='21000000-0000-4000-8000-000000000001';
  at_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
  input jsonb; row_a jsonb; rev bigint; receipt jsonb; i int;
begin
  input:=public.monster_planet_input_v1();
  if jsonb_array_length(input->'players')<>1 or (input->'players'->0->>'learningScore')::integer<>5 then
    raise exception 'Historical manual evidence and independent review backfill %',input->'players';
  end if;
  delete from auth.users where id in('aaaaaaaa-0000-4000-8000-000000000000','bbbbbbbb-0000-4000-8000-000000000000');
  if has_function_privilege('authenticated','public.monster_planet_publish_v1(bigint,date,jsonb)','execute')
    or has_function_privilege('authenticated','public.monster_planet_input_v1()','execute')
    or not has_function_privilege('service_role','public.monster_planet_input_v1()','execute') then raise exception 'RPC permissions'; end if;
  insert into auth.users(id) values(a),(b);
  insert into public.words(id,user_id,text,language) values(word,b,'imported','en');
  input:=public.monster_planet_input_v1();
  if jsonb_array_length(input->'players')<>0 then raise exception 'Imported word admitted'; end if;
  for i in 1..14 loop
    insert into public.words(id,user_id,text,language,planet_manual) values(gen_random_uuid(),a,'manual'||i,'en',true);
  end loop;
  insert into public.words(id,user_id,text,language,planet_manual) values(gen_random_uuid(),a,' MANUAL1 ','EN',true);
  -- Client creation timestamps cannot retroactively open extra daily manual-word allowances.
  insert into public.words(id,user_id,text,language,planet_manual,created_at)
    values(gen_random_uuid(),a,'backdated attempt','en',true,now()-interval '6 days');
  row_a:=public.monster_planet_input_v1()->'players'->0;
  if (row_a->>'learningScore')::int <>24 or row_a->>'id' <> a::text then raise exception 'Manual cap, owner or duplicate: %',row_a; end if;
  select id into word from public.words where user_id=a limit 1;
  perform set_config('monster_planet.attempts',jsonb_build_array(jsonb_build_object('word_id',word,'event_id','reveal','submitted',false))::text,true);
  insert into learning_private.word_events(user_id,word_id,event_id,occurred_at,payload)
    values(a,word,'reveal',at_ms,'{"kind":"answer","outcome":"incorrect"}');
  if (public.monster_planet_input_v1()->'players'->0->>'learningScore')::int <>24 then raise exception 'Revealing an answer earned effort'; end if;
  perform set_config('monster_planet.attempts',jsonb_build_array(jsonb_build_object('word_id',word,'event_id','quality','submitted',true,'used_definition',true))::text,true);
  insert into learning_private.word_events(user_id,word_id,event_id,occurred_at,payload)
    values(a,word,'quality',at_ms,'{"kind":"answer","outcome":"independent"}');
  if (public.monster_planet_input_v1()->'players'->0->>'learningScore')::int <>25 then raise exception 'Assisted score'; end if;
  insert into learning_private.word_events(user_id,word_id,event_id,occurred_at,payload)
    values(a,word,'late',at_ms-1,'{"kind":"answer","outcome":"independent"}');
  input:=public.monster_planet_input_v1(); rev:=(input->>'revision')::bigint;
  if (input->'players'->0->>'learningScore')::int<>25 then raise exception 'Repeat altered lifetime score'; end if;
  if public.monster_planet_publish_v1(rev,(input->>'day')::date,input->'state') <> rev+1 then raise exception 'CAS not committed'; end if;
  if public.monster_planet_publish_v1(rev,(input->>'day')::date,input->'state') is not null then raise exception 'Replayed CAS wrote again'; end if;
  if public.monster_planet_publish_v1(rev+1,(input->>'day')::date-1,input->'state') is not null then raise exception 'Expired date wrote'; end if;
  -- Two new eligible users are visible in one global snapshot, without personal word lists.
  insert into public.words(id,user_id,text,language,planet_manual) values(gen_random_uuid(),b,'own manual','en',true);
  input:=public.monster_planet_input_v1();
  if jsonb_array_length(input->'players')<>2 or input::text like '%own manual%' then raise exception 'Public roster'; end if;
  update auth.users set deleted_at=now() where id=b;
  if jsonb_array_length(public.monster_planet_input_v1()->'players')<>1 then raise exception 'Soft-deleted player retained'; end if;
  delete from auth.users where id in(a,b);
  input:=public.monster_planet_input_v1();
  if jsonb_array_length(input->'players')<>0 or (input->>'revision')::bigint<=rev+1 then raise exception 'Departed last account'; end if;
end $$;

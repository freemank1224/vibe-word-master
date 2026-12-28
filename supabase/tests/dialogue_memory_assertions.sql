-- Isolated PostgreSQL test after sync_dialogue_memory_v2. Runs as the migration owner.
-- Requires auth.users(id), auth.uid(), anon and authenticated. Leaves no test data.
begin;
insert into auth.users(id) values ('da100000-0000-4000-8000-000000000001'), ('da100000-0000-4000-8000-000000000002');

do $$
begin
  if has_function_privilege('anon','public.sync_dialogue_memory_v2(uuid,jsonb)','execute')
    or has_function_privilege('anon','dialogue_private.sync_memory_v2(uuid,jsonb)','execute')
    or not has_function_privilege('authenticated','public.sync_dialogue_memory_v2(uuid,jsonb)','execute')
    or has_table_privilege('authenticated','dialogue_private.memory_v2','select,insert,update,delete')
    or not (select relrowsecurity from pg_class where oid = 'dialogue_private.memory_v2'::regclass)
  then raise exception 'Incorrect dialogue memory privileges'; end if;
end $$;

set local role authenticated;
do $$
declare
  a uuid := 'da100000-0000-4000-8000-000000000001';
  b uuid := 'da100000-0000-4000-8000-000000000002';
  ms bigint := floor(extract(epoch from statement_timestamp()) / 86400)::bigint * 86400000;
  r jsonb;
  payload jsonb;
  candidate jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.sync_dialogue_memory_v2(a);
    raise exception 'Unauthenticated request succeeded';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', a::text, true);
  begin
    perform public.sync_dialogue_memory_v2(b, jsonb_build_array(jsonb_build_array(ms,1,2,3)));
    raise exception 'Wrong-owner write accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform * from dialogue_private.memory_v2;
    raise exception 'Table directly readable';
  exception when insufficient_privilege then null; end;

  foreach candidate in array array[
    'null'::jsonb, '{}', '[{}]', '[["text",1,2,3]]', '[[1,2,3,"key"]]', '[[1,2,-3,4]]',
    '[[1,2,3,4,5]]', '[[1,2,3,500]]', '[[1,2,3,19]]', '[[1,4294967296,3,4]]',
    (select jsonb_agg(jsonb_build_array(ms,i,2,3)) from generate_series(1,86) i)
  ] loop
    begin
      perform public.sync_dialogue_memory_v2(a, candidate);
      raise exception 'Invalid input accepted: %',candidate;
    exception when invalid_parameter_value then null; end;
  end loop;

  -- A device's later replay must not replace the earlier attempt, even across modes.
  payload := jsonb_build_array(jsonb_build_array(ms+2,11,22,1000));
  perform public.sync_dialogue_memory_v2(a,payload);
  r := public.sync_dialogue_memory_v2(a, jsonb_build_array(
    jsonb_build_array(ms+1,11,33,377),jsonb_build_array(ms+3,12,44,1),
    jsonb_build_array(ms-30*86400000::bigint,13,55,2),jsonb_build_array(ms+86400000,14,66,3)));
  if r->>'user_id' <> a::text or jsonb_array_length(r->'events') <> 2 or r->'events'->0->>3 <> '377'
     or public.sync_dialogue_memory_v2(a,payload) <> r then raise exception 'Merge or replay failed: %',r; end if;

  perform set_config('request.jwt.claim.sub', b::text, true);
  if public.sync_dialogue_memory_v2(b)->'events' <> '[]'::jsonb then raise exception 'Cross-account leak'; end if;
  begin
    perform public.sync_dialogue_memory_v2(a);
    raise exception 'Wrong-owner read accepted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub', a::text, true);
  select jsonb_agg(jsonb_build_array(ms+i,4294967295-i,4294967295,1498))
    into payload from generate_series(1,85) i;
  r := public.sync_dialogue_memory_v2(a,payload);
  if jsonb_array_length(r->'events') <> 85 or octet_length((r->'events')::text) > 4096
    or r->'events'->0->>3 <> '377' then raise exception 'Snapshot limits or mode reservation failed'; end if;
  if public.sync_dialogue_memory_v2(a,payload) <> r then raise exception 'Bounded replay changed state'; end if;
end $$;

reset role;
do $$
begin
  if exists(select from dialogue_private.memory_v2 where user_id = 'da100000-0000-4000-8000-000000000002')
    then raise exception 'Empty login wrote a row'; end if;
  delete from auth.users where id = 'da100000-0000-4000-8000-000000000001';
  if exists(select from dialogue_private.memory_v2 where user_id = 'da100000-0000-4000-8000-000000000001')
    then raise exception 'Account deletion retained a snapshot'; end if;
end $$;
rollback;

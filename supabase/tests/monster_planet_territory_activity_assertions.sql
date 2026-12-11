-- Run after the world fixture and the world and territory activity migrations.
begin;
do $$
declare
  a uuid:='aaaaaaaa-0000-4000-8000-000000000000'; b uuid:='bbbbbbbb-0000-4000-8000-000000000000';
  observer uuid:=gen_random_uuid();
  input jsonb:=public.monster_planet_input_v1(); rev bigint:=(input->>'revision')::bigint; day date:=(input->>'day')::date;
  state jsonb; gains jsonb; winner jsonb; packet jsonb; event_id bigint; next_rev bigint; first_id bigint;
begin
  insert into auth.users(id,created_at) values(observer,now()-interval '1 day');
  if has_function_privilege('authenticated','public.monster_planet_activity_v1(uuid,bigint,text,bigint)','execute')
    or has_function_privilege('anon','public.monster_planet_owner_stats_v1(uuid)','execute')
    or not has_function_privilege('service_role','public.monster_planet_commit_activity_v1(bigint,date,jsonb,jsonb)','execute')
    or has_table_privilege('authenticated','public.monster_planet_activity_signal','update')
    or has_table_privilege('anon','public.monster_planet_activity_signal','select')
    then raise exception 'Unexpected public activity privileges'; end if;
  select jsonb_agg(jsonb_build_object('dot',i::text,'ownerId',a,'ownerName','Alice','cause','growth') order by i)
    into gains from generate_series(1,32) i;
  state:=jsonb_set(input->'state','{owners}',(select jsonb_agg(jsonb_build_array(i::text,a)) from generate_series(1,32)i));
  next_rev:=public.monster_planet_commit_activity_v1(rev,day,state,gains);
  if next_rev<>rev+1 or public.monster_planet_commit_activity_v1(rev,day,state,gains) is not null then raise exception 'CAS replay'; end if;
  if (select count(*) from monster_planet_private.territory_events)<>32
      or (select revision from public.monster_planet_activity_signal where singleton)<>next_rev then raise exception 'Activity or signal'; end if;
  rev:=next_rev;
  packet:=public.monster_planet_activity_v1(observer,rev);
  if (packet#>>'{activity,broadcastUnread}')::int<>32 or jsonb_array_length(packet#>'{activity,broadcasts}')<>30
    or jsonb_array_length(packet->'recentClaims')<>32 then raise exception 'Observer broadcast page'; end if;
  first_id:=(packet#>>'{activity,broadcasts,0,id}')::bigint;
  if jsonb_array_length(public.monster_planet_activity_page_v1(observer,'broadcasts',(packet#>>'{activity,broadcasts,29,id}')::bigint))<>2
    then raise exception 'Page cursor skipped a row'; end if;
  -- The first dot is lost in a duel, then a delayed acknowledgement cannot clear the newer event.
  state:=jsonb_set(state,'{owners,0,1}',to_jsonb(b));
  winner:=jsonb_build_array(jsonb_build_object('dot','1','ownerId',b,'ownerName','Bob','cause','duel','previousOwnerId',a,
    'beforeCount',32,'afterCount',31));
  rev:=public.monster_planet_commit_activity_v1(rev,day,state,winner);
  packet:=public.monster_planet_activity_v1(a,rev,'broadcasts',first_id);
  if (packet#>>'{activity,broadcastUnread}')::int<>1 or (packet#>>'{activity,lossUnread}')::int<>1 or
    (packet#>>'{activity,losses,0,beforeCount}')::int<>32 or (packet#>>'{activity,losses,0,afterCount}')::int<>31
    or packet#>>'{activity,losses,0,ownerName}'<>'Bob' or packet#>>'{activity,losses,0,occurredAt}' is null
    then raise exception 'Loss / independent unread state: %',packet->'activity'; end if;
  event_id:=(packet#>>'{activity,losses,0,id}')::bigint;
  perform public.monster_planet_activity_v1(a,rev,'losses',event_id);
  packet:=public.monster_planet_activity_v1(a,rev,'broadcasts',first_id-1);
  if (packet#>>'{activity,lossUnread}')::int<>0 or (packet#>>'{activity,broadcastUnread}')::int<>1 then raise exception 'Receipt moved backward'; end if;
  packet:=public.monster_planet_activity_v1(observer,rev,'losses',event_id);
  if (packet#>>'{activity,broadcastUnread}')::int<>33 or packet#>'{activity,losses}'<>'[]'
    or (packet#>'{activity,broadcasts,0}') ?| array['previousOwnerId','beforeCount','afterCount']
    then raise exception 'Nonparticipant received private fields or shared cursor'; end if;
  update monster_planet_private.territory_events set occurred_at=now()-interval '24 hours' where id<event_id;
  packet:=public.monster_planet_activity_v1(a,rev);
  if jsonb_array_length(packet->'recentClaims')<>1 or packet#>>'{recentClaims,0,0}'<>'1'
    or jsonb_array_length(packet#>'{activity,broadcasts}')<>30 then raise exception '24 hour marker expiry changed event history'; end if;
  insert into public.user_wallets values(a,73);
  insert into public.leaderboards values(a,23),(a,4.5);
  update public.words set deleted=true where user_id=a and text='uncertain';
  if public.monster_planet_owner_stats_v1(a) is distinct from '{"coins":73,"wordCount":1,"totalScore":27.5}'::jsonb
    or public.monster_planet_owner_stats_v1(observer) is not null then raise exception 'Public profile scope or values'; end if;
  rev:=public.monster_planet_commit_activity_v1(rev,day,state,'[]');
  if (select revision from public.monster_planet_activity_signal where singleton)<>rev-1 then raise exception 'Empty commit signalled activity'; end if;
end $$;
-- A signed-in guest and a registered account both have the authenticated DB role.
grant usage on schema auth to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000000',true);
select set_config('request.jwt.claims','{"is_anonymous":true}',true);
do $$begin
  if exists(select 1 from public.monster_planet_activity_signal) then raise exception 'Guest saw registered signal'; end if;
end $$;
select set_config('request.jwt.claims','{"is_anonymous":false}',true);
do $$begin
  if not exists(select 1 from public.monster_planet_activity_signal) then raise exception 'Registered viewer missed signal'; end if;
end $$;
rollback;

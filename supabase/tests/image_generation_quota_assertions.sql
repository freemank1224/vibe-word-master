-- Disposable PostgreSQL only. Run bash supabase/tests/verify_image_generation_quota.sh.
begin;
do $$ begin
  if current_database() <> 'quota_test' then raise exception 'Use the disposable quota_test database'; end if;
end $$;
create extension dblink;
insert into auth.users values ('00000000-0000-0000-0000-000000000001');
do $$
declare
  account constant uuid := '00000000-0000-0000-0000-000000000001';
  request uuid;
  lease jsonb;
begin
  for i in 1..9 loop
    request := gen_random_uuid();
    lease := public.reserve_image_generation(account, request, 'word ' || i, 'en');
    assert lease->>'status' = 'reserved';
    assert public.finish_image_generation(account, request, (lease->>'reservation_id')::uuid, true);
  end loop;
end $$;
commit;

-- Leave the tenth reservation uncommitted while an independent session tries for it.
select dblink_connect('challenger', format(
  'host=127.0.0.1 port=%s dbname=quota_test user=postgres password=localtest application_name=quota_challenger',
  current_setting('port')));
begin;
do $$
declare lease jsonb;
begin
  lease := public.reserve_image_generation('00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000010', 'tenth', 'en');
  assert lease->>'status' = 'reserved';
  perform dblink_send_query('challenger', $query$
    select public.reserve_image_generation('00000000-0000-0000-0000-000000000001',
      gen_random_uuid(), 'eleventh', 'en')->>'status'
  $query$);
  -- A missing lock lets the challenger finish before the commit and the check below fails.
  for i in 1..500 loop
    perform pg_stat_clear_snapshot();
    exit when dblink_is_busy('challenger') = 0 or exists (
      select 1 from pg_stat_activity where application_name = 'quota_challenger' and wait_event_type = 'Lock');
    if i = 500 then raise exception 'Challenger did not reach the final slot'; end if;
    perform pg_sleep(0.01);
  end loop;
end $$;
commit;

do $$
declare
  account constant uuid := '00000000-0000-0000-0000-000000000001';
  request constant uuid := '00000000-0000-0000-0000-000000000010';
  lease uuid;
  challenger_status text;
begin
  select status into strict challenger_status from dblink_get_result('challenger') as r(status text);
  assert challenger_status = 'quota_busy';
  select reservation_id into strict lease from public.image_generation_quota_requests
    where user_id = account and request_id = request;
  assert public.finish_image_generation(account, request, lease, true);
  assert public.finish_image_generation(account, request, lease, true);
  assert public.reserve_image_generation(account, request, 'tenth', 'en')->>'status' = 'completed';
  assert public.reserve_image_generation(account, gen_random_uuid(), 'eleventh', 'en')->>'status' = 'quota_exhausted';
end $$;
select dblink_disconnect('challenger');

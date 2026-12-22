-- Only for an isolated test database with the application schema.
-- Synthetic scores cover ties, the day boundary and the caller's visibility.
begin;
do $guard$
begin
  if current_setting('vocab.isolated_fixture', true) is distinct from 'on'
     or inet_server_addr() is not null then
    raise exception 'Use a disposable local database over a Unix socket with vocab.isolated_fixture=on';
  end if;
end
$guard$;
set local statement_timeout = '5s';
select set_config('qa.me', gen_random_uuid()::text, true);
select set_config('qa.peer', gen_random_uuid()::text, true);
select set_config('qa.other', gen_random_uuid()::text, true);
select set_config('request.jwt.claim.sub', current_setting('qa.me'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',auth.uid(),'role','authenticated')::text, true);

insert into auth.users(id) values (auth.uid()), (current_setting('qa.peer')::uuid), (current_setting('qa.other')::uuid);
insert into public.leaderboards (
  user_id, rank_date, total_score, rank_position, test_count_score, new_words_score,
  accuracy_score, difficulty_score, tests_completed, new_words_added, accuracy_rate, avg_difficulty
)
select current_setting('qa.' || who)::uuid,
       (current_timestamp at time zone 'UTC' at time zone 'Asia/Shanghai')::date - days_ago,
       score, pos, 0, 0, 0, 0, 0, 0, 0, 0
from (values
  ('me', 0, 10, 1), ('peer', 0, 10, 2), ('other', 0, 5, 3),
  ('me', 7, 20, 1), ('peer', 7, 15, 2), ('me', 8, 30, 1)
) scores(who, days_ago, score, pos);

set local role authenticated;
do $test$
declare
  scores numeric[];
  percentiles integer[];
begin
  select array_agg(total_score), array_agg(percentile)
  into scores, percentiles from public.get_user_rank_history(null, 7);
  if scores is distinct from array[10, 20]::numeric[] or percentiles is distinct from array[33, 50] then
    raise exception 'Unexpected history or percentile: %, %', scores, percentiles;
  end if;
  if (select count(*) from public.get_user_rank_history(auth.uid())) <> 3 then
    raise exception 'Unexpected default history window';
  end if;
end
$test$;

reset role;
-- In the fixture only, constrain visibility to check that history honors RLS.
create policy qa_self_only on public.leaderboards as restrictive for select
  to authenticated using (user_id = auth.uid());
set local role authenticated;
do $test$
begin
  if exists (select from public.get_user_rank_history(current_setting('qa.peer')::uuid))
     or exists (select from public.get_user_rank_history() where percentile <> 0)
     or (select count(*) from public.get_user_rank_history()) <> 3 then
    raise exception 'Rank history must use only rows visible to the caller';
  end if;
end
$test$;
rollback;

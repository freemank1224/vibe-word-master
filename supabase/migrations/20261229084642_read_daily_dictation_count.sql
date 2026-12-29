begin;
set local lock_timeout = '3s';

-- Read the same Shanghai day and ordinary question count as the leaderboard.
-- Keep event IDs so an upload whose acknowledgement was lost can be reconciled.
create function learning_private.get_my_daily_dictation_v1() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  learner uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
  dialogue_count bigint;
  rounds jsonb;
begin
  if learner is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select coalesce(sum(test_count) filter (where is_dialogue),0),
         coalesce(jsonb_object_agg(event_id,test_count) filter (where not is_dialogue),'{}'::jsonb)
    into dialogue_count,rounds
    from (
      select event_id,test_count,
        (event_id like 'dialogue:cloze:%' or event_id like 'dialogue:dictation:%') as is_dialogue
      from learning_private.test_events
      where user_id=learner and record_date=today
    ) events;

  -- Older clients may have contributed to daily_stats without an event ID.
  return jsonb_build_object('user_id',learner,'day',today,'rounds',rounds,
    'total',coalesce((select total_count-dialogue_count from public.daily_stats
                      where user_id=learner and date=today),0));
end $$;
revoke all on function learning_private.get_my_daily_dictation_v1() from public,anon,authenticated,service_role;
grant execute on function learning_private.get_my_daily_dictation_v1() to authenticated;

create function public.get_my_daily_dictation_v1() returns jsonb
language sql stable security invoker set search_path='' as $$
  select learning_private.get_my_daily_dictation_v1()
$$;
revoke all on function public.get_my_daily_dictation_v1() from public,anon,authenticated,service_role;
grant execute on function public.get_my_daily_dictation_v1() to authenticated;

commit;

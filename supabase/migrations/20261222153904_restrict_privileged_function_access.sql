-- Limit changes to reviewed signatures. Older installs have additional
-- overloads and retired functions that are absent from the schema snapshot.
set local lock_timeout = '3s';

-- Rank history only reads the leaderboard visible to the caller. Retain its
-- API and ACL, and qualify inner columns that collide with OUT parameters.
create or replace function public.get_user_rank_history(
  p_user_id uuid default null, p_days integer default 30
)
returns table(rank_date date, rank_position integer, total_score numeric, percentile integer)
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_target_user uuid := coalesce(p_user_id, auth.uid());
begin
  return query
  select l.rank_date, l.rank_position, l.total_score,
         (select round((count(*) filter (where peer.total_score < l.total_score))::numeric
                       / count(*) * 100)::integer
          from public.leaderboards peer
          where peer.rank_date = l.rank_date) as percentile
  from public.leaderboards l
  where l.user_id = v_target_user
    and l.rank_date >= (current_timestamp at time zone 'UTC' at time zone 'Asia/Shanghai')::date
                        - (p_days || ' days')::interval
  order by l.rank_date desc;
end;
$function$;

do $migration$
declare
  -- The app calls these after sign-in, including both stats sync fallbacks.
  client_functions constant text[] := array[
    'public.award_achievement_coins(text)',
    'public.award_all_achievements_bonus()',
    'public.award_game_coins(text, text, integer)',
    'public.claim_daily_login_reward()',
    'public.get_global_champions()',
    'public.get_global_leaderboard(text, integer)',
    'public.get_leaderboard(date, integer, boolean)',
    'public.get_puzzle_game_leaderboard(text, text, date, integer)',
    'public.get_user_rank_history(uuid, integer)',
    'public.get_wallet_state(integer)',
    'public.get_word_strike_leaderboard(text, text, date, integer)',
    'public.record_puzzle_game_round(numeric, numeric, numeric, numeric, integer, integer, integer, integer, integer, integer, text, date)',
    'public.record_word_strike_round(numeric, numeric, numeric, numeric, integer, integer, integer, integer, integer, integer, integer, integer, text, date)',
    'public.sync_todays_stats()',
    'public.sync_todays_stats_with_timezone(integer)'
  ];
  -- Owner-run triggers, cron, service-side tasks and retired RPCs.
  internal_functions constant text[] := array[
    'public.backfill_daily_stats_from_words(date, date)',
    'public.calculate_daily_leaderboard(date)',
    'public.check_user_email_exists(text)',
    'public.cleanup_buffer()',
    'public.cleanup_global_word_resources_after_words_write()',
    'public.cleanup_global_word_resources_for_key(text, character varying)',
    'public.consolidate_daily_stats()',
    'public.enqueue_image_asset_storage_cleanup(text, text)',
    'public.enqueue_pronunciation_asset_storage_cleanup(text, text)',
    'public.ensure_lexeme_entry(text, character varying, text, text)',
    'public.freeze_historical_stats()',
    'public.freeze_previous_days()',
    'public.get_current_user_ranking(date)',
    'public.get_scene_game_leaderboard(text, text, text, date, integer)',
    'public.get_user_timezone_offset()',
    'public.init_user_timezone(integer)',
    'public.initialize_leaderboard_history()',
    'public.record_scene_game_round(text, text, integer, integer, integer, numeric, numeric, numeric, numeric, integer, integer, integer, integer, integer, integer, uuid, date)',
    'public.record_test_and_sync_stats(date, date, integer, integer, numeric, integer, bigint)',
    'public.sync_missing_lexeme_backfill_job()',
    'public.sync_stats_for_date(date)',
    'public.sync_todays_stats_frozen()',
    'public.sync_word_lexeme_before_write()',
    'public.sync_word_meaning_after_write()'
  ];
  -- These invoker functions still use unqualified application table names.
  needs_public constant text[] := array[
    'public.cleanup_orphaned_words()',
    'public.get_daily_stats(uuid)',
    'public.get_user_timezone(uuid)',
    'public.init_user_timezone(uuid, integer, text)',
    'public.sync_todays_stats_frozen(uuid)'
  ];
  qualified constant text[] := array[
    'public.backfill_daily_stats_from_words(date, date)',
    'public.cleanup_buffer()',
    'public.consolidate_daily_stats()',
    'public.freeze_historical_stats()',
    'public.freeze_previous_days()',
    'public.get_user_timezone_offset()',
    'public.init_user_timezone(integer)',
    'public.sync_stats_for_date(date)',
    'public.sync_todays_stats()',
    'public.sync_todays_stats_frozen()',
    'public.sync_todays_stats_with_timezone(integer)',
    'public.update_updated_at_column()',
    'public.update_watcha_mapping_updated_at()'
  ];
  signature text;
  target regprocedure;
  is_client boolean;
begin
  foreach signature in array qualified || needs_public loop
    target := to_regprocedure(signature);
    if target is null then
      continue;
    end if;

    -- Keep temporary relations behind the trusted schemas.
    if signature = any(needs_public) then
      execute format('alter function %s set search_path = pg_catalog, public, pg_temp', target);
    else
      execute format('alter function %s set search_path = pg_catalog, pg_temp', target);
    end if;
  end loop;

  foreach signature in array client_functions || internal_functions loop
    target := to_regprocedure(signature);
    if target is null then
      continue;
    end if;

    is_client := signature = any(client_functions);
    execute format('revoke execute on function %s from public, anon', target);
    if not is_client then
      execute format('revoke execute on function %s from authenticated', target);
    end if;

    -- Do not add new grants. Abort if the existing explicit grants are
    -- insufficient or if an inherited grant would defeat a restriction.
    if has_function_privilege('anon', target, 'EXECUTE')
       or has_function_privilege('authenticated', target, 'EXECUTE') <> is_client
       or not has_function_privilege('service_role', target, 'EXECUTE') then
      raise exception 'Unexpected execution rights for %', signature;
    end if;
  end loop;
end
$migration$;

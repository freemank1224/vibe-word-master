-- Read-only catalog checks for the application schema after all migrations.
-- No API call, account or fixture required. Exclude extension-owned routines.
do $checks$
declare
  signed_in constant regprocedure[] := array[
    'public.award_achievement_coins(text)'::regprocedure,
    'public.award_all_achievements_bonus()'::regprocedure,
    'public.award_game_coins(text, text, integer)'::regprocedure,
    'public.claim_daily_login_reward()'::regprocedure,
    'public.get_global_champions()'::regprocedure,
    'public.get_global_leaderboard(text, integer)'::regprocedure,
    'public.get_leaderboard(date, integer, boolean)'::regprocedure,
    'public.get_puzzle_game_leaderboard(text, text, date, integer)'::regprocedure,
    'public.get_user_rank_history(uuid, integer)'::regprocedure,
    'public.get_wallet_state(integer)'::regprocedure,
    'public.get_word_strike_leaderboard(text, text, date, integer)'::regprocedure,
    'public.record_puzzle_game_round(numeric, numeric, numeric, numeric, integer, integer, integer, integer, integer, integer, text, date)'::regprocedure,
    'public.record_word_strike_round(numeric, numeric, numeric, numeric, integer, integer, integer, integer, integer, integer, integer, integer, text, date)'::regprocedure,
    'public.sync_todays_stats()'::regprocedure,
    'public.sync_todays_stats_with_timezone(integer)'::regprocedure
  ];
  fn record;
  target regprocedure;
begin
  foreach target in array signed_in loop
    if not has_function_privilege('authenticated', target, 'execute')
       or not has_function_privilege('service_role', target, 'execute')
       or has_function_privilege('anon', target, 'execute') then
      raise exception 'Unexpected access to signed-in RPC %', target;
    end if;
  end loop;

  for fn in
    select p.oid::regprocedure as id, p.prosecdef, p.proconfig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
      )
  loop
    if not exists (select from unnest(fn.proconfig) s where s like 'search_path=%') then
      raise exception 'Unpinned search_path on %', fn.id;
    end if;
    if not fn.prosecdef then
      continue;
    end if;
    if fn.id = 'public.get_user_rank_history(uuid, integer)'::regprocedure then
      raise exception 'Rank history must run with caller privileges';
    end if;
    if has_function_privilege('anon', fn.id, 'execute')
       or (has_function_privilege('authenticated', fn.id, 'execute')
           and fn.id <> all(signed_in)) then
      raise exception 'Unexpected client access to privileged function %', fn.id;
    end if;
  end loop;

  -- These are used by server functions and background jobs.
  foreach target in array array[
    'public.calculate_daily_leaderboard(date)'::regprocedure,
    'public.check_user_email_exists(text)'::regprocedure,
    'public.ensure_lexeme_entry(text, character varying, text, text)'::regprocedure
  ] loop
    if not has_function_privilege('service_role', target, 'execute') then
      raise exception 'Missing backend access to %', target;
    end if;
  end loop;
end
$checks$;

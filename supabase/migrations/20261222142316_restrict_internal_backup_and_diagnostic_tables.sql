-- These legacy backups and diagnostic logs are only used by administrators
-- and the owner-run statistics function. Some are absent on fresh installs.
-- Leave the owner, service role, data and all application tables untouched.
set local lock_timeout = '3s';

do $migration$
declare
  internal_table text;
begin
  foreach internal_table in array array[
    'daily_stats_current_backup',
    'daily_stats_old_backup',
    'sessions_backup',
    'timezone_mismatch_log',
    'version_conflict_log',
    'words_backup',
    'words_integrity_backup_20260629'
  ] loop
    if to_regclass(format('public.%I', internal_table)) is null then
      continue;
    end if;
    execute format('alter table only public.%I enable row level security', internal_table);
    execute format('revoke all privileges on table public.%I from public, anon, authenticated', internal_table);
  end loop;
end
$migration$;

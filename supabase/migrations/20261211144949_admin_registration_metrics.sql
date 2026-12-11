begin;

create schema admin_metrics_private;
revoke all on schema admin_metrics_private from public, anon, authenticated;

create table admin_metrics_private.registration_days (
  day date primary key,
  added bigint not null check (added >= 0),
  removed bigint not null check (removed >= 0)
);

create table admin_metrics_private.registration_tracking (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null default statement_timestamp()
);

alter table admin_metrics_private.registration_days enable row level security;
alter table admin_metrics_private.registration_tracking enable row level security;
grant usage on schema admin_metrics_private to service_role;
grant select on admin_metrics_private.registration_days, admin_metrics_private.registration_tracking to service_role;

create function admin_metrics_private.record_registration_change()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was_registered boolean := false;
  is_registered boolean := false;
begin
  if tg_op <> 'INSERT' then
    was_registered := old.deleted_at is null and not coalesce(old.is_anonymous, false);
  end if;
  if tg_op <> 'DELETE' then
    is_registered := new.deleted_at is null and not coalesce(new.is_anonymous, false);
  end if;

  if was_registered <> is_registered then
    insert into admin_metrics_private.registration_days as totals (day, added, removed)
    values (
      (statement_timestamp() at time zone 'Asia/Shanghai')::date,
      is_registered::integer,
      was_registered::integer
    )
    on conflict (day) do update
    set added = totals.added + excluded.added,
        removed = totals.removed + excluded.removed;
  end if;
  return null;
end;
$$;
revoke all on function admin_metrics_private.record_registration_change() from public, anon, authenticated;

create function public.admin_registration_stats(p_days integer default 30)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select statement_timestamp() as as_of,
      (statement_timestamp() at time zone 'Asia/Shanghai')::date as last_day,
      greatest(1, least(coalesce(p_days, 30), 365)) as days
  ), period as (
    select as_of, last_day, days, last_day - (days - 1) as first_day from bounds
  ), opening_total as (
    select coalesce(sum(activity.added - activity.removed), 0) as total
    from admin_metrics_private.registration_days as activity, period
    where activity.day < period.first_day
  ), history as (
    select period.first_day + offsets.offset_days as day,
      coalesce(activity.added, 0) as added,
      coalesce(activity.removed, 0) as removed,
      (opening_total.total + sum(coalesce(activity.added - activity.removed, 0))
        over (order by offsets.offset_days))::bigint as total
    from period
    cross join opening_total
    cross join lateral generate_series(0, period.days - 1) as offsets(offset_days)
    left join admin_metrics_private.registration_days as activity
      on activity.day = period.first_day + offsets.offset_days
  )
  select jsonb_build_object(
    'asOf', period.as_of,
    'trackingSince', tracking.started_at,
    'total', (select total from history where day = period.last_day),
    'history', (select jsonb_agg(to_jsonb(history) order by day) from history)
  )
  from period
  cross join admin_metrics_private.registration_tracking as tracking;
$$;
revoke all on function public.admin_registration_stats(integer) from public, anon, authenticated;
grant execute on function public.admin_registration_stats(integer) to service_role;

-- Seed and install the trigger under the same write lock so a registration
-- cannot be missed or counted twice at cutover.
set local lock_timeout = '5s';
lock table auth.users in share row exclusive mode;
insert into admin_metrics_private.registration_tracking default values;

with account_days as (
  select
    (least(coalesce(u.created_at, u.deleted_at, tracking.started_at), u.deleted_at, tracking.started_at)
      at time zone 'Asia/Shanghai')::date as joined_day,
    case when u.deleted_at is not null then
      (least(u.deleted_at, tracking.started_at) at time zone 'Asia/Shanghai')::date
    end as left_day
  from auth.users as u
  cross join admin_metrics_private.registration_tracking as tracking
  where not coalesce(u.is_anonymous, false)
)
insert into admin_metrics_private.registration_days (day, added, removed)
select events.day, sum(events.added), sum(events.removed)
from account_days
cross join lateral (values (joined_day, 1, 0), (left_day, 0, 1)) as events(day, added, removed)
where events.day is not null
group by events.day;

create trigger admin_record_registration_change
after insert or delete or update of deleted_at, is_anonymous on auth.users
for each row execute function admin_metrics_private.record_registration_change();

commit;

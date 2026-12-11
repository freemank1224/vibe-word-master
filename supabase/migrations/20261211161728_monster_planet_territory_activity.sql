begin;

create table monster_planet_private.territory_events (
  id bigint generated always as identity primary key,
  revision bigint not null,
  occurred_at timestamptz not null default statement_timestamp(),
  dot text not null,
  owner_id uuid not null,
  owner_name text not null,
  cause text not null check (cause in ('growth','duel')),
  previous_owner_id uuid,
  before_count integer,
  after_count integer,
  check ((cause='growth' and previous_owner_id is null and before_count is null and after_count is null)
      or (cause='duel' and previous_owner_id is not null and before_count is not null and after_count is not null))
);
create index planet_events_by_loser on monster_planet_private.territory_events(previous_owner_id,id desc)
  where previous_owner_id is not null;
create index planet_events_by_time on monster_planet_private.territory_events(occurred_at);
create table monster_planet_private.activity_receipts (
  viewer uuid references auth.users on delete cascade,
  channel text check (channel in ('broadcasts','losses')),
  through_id bigint not null,
  primary key(viewer,channel)
);
alter table monster_planet_private.territory_events enable row level security;
alter table monster_planet_private.activity_receipts enable row level security;
revoke all on monster_planet_private.territory_events, monster_planet_private.activity_receipts from public, anon, authenticated;

-- Realtime subscribers receive only a new map revision. The authenticated Edge request
-- serves the public announcements and the viewer's private losses from the same ledger.
create table public.monster_planet_activity_signal (
  singleton boolean primary key check(singleton),
  revision bigint not null
);
insert into public.monster_planet_activity_signal values (true,0);
alter table public.monster_planet_activity_signal enable row level security;
revoke all on public.monster_planet_activity_signal from public, anon, authenticated;
grant select on public.monster_planet_activity_signal to authenticated;
create policy registered_read_planet_activity_signal on public.monster_planet_activity_signal
  for select to authenticated using ((select auth.uid()) is not null
    and not coalesce(((select auth.jwt())->>'is_anonymous')::boolean,false));
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
      and schemaname='public' and tablename='monster_planet_activity_signal') then
    alter publication supabase_realtime add table public.monster_planet_activity_signal;
  end if;
end $$;

-- The existing revision CAS locks the single world row until commit. A stale writer
-- cannot append an event, publish a signal, or repeat a settled transfer.
create function public.monster_planet_commit_activity_v1(p_revision bigint,p_day date,p_state jsonb,p_events jsonb)
returns bigint language plpgsql volatile security definer set search_path='' as $$
declare published bigint;
begin
  published:=public.monster_planet_publish_v1(p_revision,p_day,p_state);
  if published is not null and jsonb_array_length(p_events)>0 then
    insert into monster_planet_private.territory_events(revision,dot,owner_id,owner_name,cause,previous_owner_id,before_count,after_count)
    select published,e->>'dot',(e->>'ownerId')::uuid,e->>'ownerName',e->>'cause',(e->>'previousOwnerId')::uuid,
      (e->>'beforeCount')::integer,(e->>'afterCount')::integer
    from jsonb_array_elements(p_events) with ordinality as changes(e,i) order by i;
    update public.monster_planet_activity_signal set revision=published where singleton;
  end if;
  return published;
end $$;

create function public.monster_planet_activity_page_v1(p_viewer uuid,p_channel text,p_before bigint default null,p_revision bigint default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id',e.id,'dot',e.dot,'ownerId',e.owner_id,'ownerName',e.owner_name,'occurredAt',e.occurred_at,'cause',e.cause)
    || case when p_channel='losses' then jsonb_build_object('previousOwnerId',e.previous_owner_id,
       'beforeCount',e.before_count,'afterCount',e.after_count) else '{}'::jsonb end order by e.id desc), '[]'::jsonb)
  from (select * from monster_planet_private.territory_events
    where (p_channel='broadcasts' or (p_channel='losses' and previous_owner_id=p_viewer))
      and (p_before is null or id<p_before) and (p_revision is null or revision<=p_revision)
    order by id desc limit 30) e
$$;

create function public.monster_planet_activity_v1(p_viewer uuid,p_revision bigint,p_channel text default null,p_through bigint default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  registered_at timestamptz;
  seen_broadcast bigint;
  seen_loss bigint;
begin
  select coalesce(created_at,'-infinity') into strict registered_at from auth.users
    where id=p_viewer and deleted_at is null and not coalesce(is_anonymous,false);
  if p_channel is not null and exists (
    select 1 from monster_planet_private.territory_events where id=p_through and revision<=p_revision
      and (p_channel='broadcasts' or (p_channel='losses' and previous_owner_id=p_viewer))
  ) then
    insert into monster_planet_private.activity_receipts as receipts(viewer,channel,through_id)
      values(p_viewer,p_channel,p_through) on conflict(viewer,channel) do update
        set through_id=greatest(receipts.through_id,excluded.through_id);
  end if;
  select coalesce(max(through_id) filter(where channel='broadcasts'),0),coalesce(max(through_id) filter(where channel='losses'),0)
    into seen_broadcast,seen_loss from monster_planet_private.activity_receipts where viewer=p_viewer;
  return jsonb_build_object(
    'activity',jsonb_build_object(
      'broadcasts',public.monster_planet_activity_page_v1(p_viewer,'broadcasts',null,p_revision),
      'losses',public.monster_planet_activity_page_v1(p_viewer,'losses',null,p_revision),
      'broadcastUnread',(select count(*) from monster_planet_private.territory_events
        where revision<=p_revision and id>seen_broadcast and occurred_at>=registered_at),
      'lossUnread',(select count(*) from monster_planet_private.territory_events
        where revision<=p_revision and id>seen_loss and previous_owner_id=p_viewer)),
    'recentClaims',(select coalesce(jsonb_agg(jsonb_build_array(dot,occurred_at) order by id),'[]'::jsonb) from (
      select distinct on(dot) id,dot,occurred_at from monster_planet_private.territory_events
      where revision<=p_revision and occurred_at>statement_timestamp()-interval '24 hours' order by dot,id desc
    ) recent));
end $$;

-- Scope the on-demand profile to current registered landholders. Only the same
-- aggregate daily points and coin balance used by the existing rankings leave the DB.
create function public.monster_planet_owner_stats_v1(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'coins',coalesce((select balance from public.user_wallets where user_id=p_owner),0),
    'wordCount',(select count(*) from public.words where user_id=p_owner and not coalesce(deleted,false) and deleted_at is null),
    'totalScore',coalesce((select sum(total_score) from public.leaderboards where user_id=p_owner),0))
  from auth.users u where u.id=p_owner and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    and exists(select 1 from monster_planet_private.world w cross join lateral jsonb_array_elements(w.map->'owners') cell
      where w.singleton and cell->>1=p_owner::text)
$$;

revoke all on function public.monster_planet_commit_activity_v1(bigint,date,jsonb,jsonb),
  public.monster_planet_activity_page_v1(uuid,text,bigint,bigint), public.monster_planet_activity_v1(uuid,bigint,text,bigint),
  public.monster_planet_owner_stats_v1(uuid) from public,anon,authenticated;
grant execute on function public.monster_planet_commit_activity_v1(bigint,date,jsonb,jsonb),
  public.monster_planet_activity_page_v1(uuid,text,bigint,bigint), public.monster_planet_activity_v1(uuid,bigint,text,bigint),
  public.monster_planet_owner_stats_v1(uuid) to service_role;

commit;

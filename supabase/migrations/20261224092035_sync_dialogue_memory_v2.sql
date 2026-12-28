begin;

create schema if not exists dialogue_private;
revoke all on schema dialogue_private from public, anon, authenticated;
grant usage on schema dialogue_private to authenticated;

-- One bounded snapshot per account. No text, user submissions, API settings or recordings.
create table dialogue_private.memory_v2 (
  user_id uuid primary key references auth.users(id) on delete cascade,
  events jsonb not null default '[]'::jsonb
    check (jsonb_typeof(events) = 'array' and jsonb_array_length(events) <= 85 and octet_length(events::text) <= 4096)
);
alter table dialogue_private.memory_v2 enable row level security;
revoke all on dialogue_private.memory_v2 from public, anon, authenticated;

-- Clients can merge their own account only. No direct table access or arbitrary
-- replacements. This procedure owns the row lock until the merge commits.
create function dialogue_private.sync_memory_v2(p_user_id uuid, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  utc_day bigint := floor(extract(epoch from statement_timestamp()) / 86400)::bigint;
  low_ms bigint := (utc_day - 29) * 86400000;
  high_ms bigint := (utc_day + 1) * 86400000;
  old_events jsonb;
  merged jsonb;
  row_data jsonb;
  has_fresh boolean := false;
begin
  if owner_id is null or p_user_id is distinct from owner_id then
    raise exception 'Account mismatch' using errcode = '42501';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or octet_length(p_events::text) > 4096 then
    raise exception 'Invalid dialogue summary' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 85 then
    raise exception 'Too many dialogue entries' using errcode = '22023';
  end if;
  for row_data in select value from jsonb_array_elements(p_events) loop
    -- [UTC milliseconds, sentence fingerprint, skill fingerprint, kind/outcome/issue/scene]
    -- Digit positions 0..5, 0..4, 0..9, 0..8. Kinds 2..5 are migrated v1 summaries.
    if row_data::text !~ '^\[[0-9]{1,13}, [0-9]{1,10}, [0-9]{1,10}, [0-9]{1,4}\]$' then
      raise exception 'Invalid dialogue entry' using errcode = '22023';
    end if;
    if (row_data->>1)::bigint > 4294967295 or (row_data->>2)::bigint > 4294967295
       or (row_data->>3)::int > 5000 or (row_data->>3)::int % 1000 >= 500 or (row_data->>3)::int % 10 > 8 then
      raise exception 'Invalid dialogue codes' using errcode = '22023';
    end if;
    if (row_data->>0)::bigint >= low_ms and (row_data->>0)::bigint < high_ms then
      has_fresh := true;
    end if;
  end loop;

  -- Serialise concurrent first writes as well as updates. Empty logins never insert rows.
  if has_fresh then
    insert into dialogue_private.memory_v2(user_id) values(owner_id) on conflict (user_id) do nothing;
  end if;
  select events into old_events from dialogue_private.memory_v2 where user_id = owner_id for update;
  if not found then
    return jsonb_build_object('user_id', owner_id, 'events', '[]'::jsonb);
  end if;

  with incoming as (
    select e, (e->>0)::bigint as ms, (e->>1)::bigint as sentence,
           (e->>2)::bigint as skill, (e->>3)::int as code, (e->>3)::int / 1000 as kind
      from jsonb_array_elements(old_events || p_events) as q(e)
  ), first_exposure as (
    select distinct on (sentence) * from incoming
      where ms >= low_ms and ms < high_ms
      order by sentence, ms, skill, code
  ), ranked as (
    select *,
      row_number() over (partition by case when kind < 4 then kind % 2 end order by ms desc, sentence desc) as mode_rank,
      row_number() over (partition by kind in (0, 1, 5) order by ms desc, sentence desc) as reply_rank
    from first_exposure
  ), retained as (
    select * from ranked
      order by ((kind < 4 and mode_rank <= 20) or (kind in (0, 1, 5) and reply_rank <= 20)) desc,
        ms desc, sentence desc
      limit 85
  )
  select coalesce(jsonb_agg(e order by ms, sentence), '[]'::jsonb) into merged from retained;

  if merged is distinct from old_events then
    update dialogue_private.memory_v2 set events = merged where user_id = owner_id;
  end if;
  return jsonb_build_object('user_id', owner_id, 'events', merged);
end;
$$;
revoke all on function dialogue_private.sync_memory_v2(uuid,jsonb) from public, anon, authenticated;
grant execute on function dialogue_private.sync_memory_v2(uuid,jsonb) to authenticated;

create function public.sync_dialogue_memory_v2(p_user_id uuid, p_events jsonb default '[]'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select dialogue_private.sync_memory_v2(p_user_id, p_events);
$$;
revoke all on function public.sync_dialogue_memory_v2(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.sync_dialogue_memory_v2(uuid,jsonb) to authenticated;

commit;

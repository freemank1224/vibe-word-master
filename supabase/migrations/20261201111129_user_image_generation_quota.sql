-- This ledger starts empty. Historical assets and cache hits consume no quota.
create table public.image_generation_quota_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  word text not null,
  language text not null,
  reservation_id uuid not null default gen_random_uuid(),
  reserved_at timestamptz not null default clock_timestamp(),
  completed boolean not null default false,
  primary key (user_id, request_id)
);

alter table public.image_generation_quota_requests enable row level security;
revoke all on public.image_generation_quota_requests from public, anon, authenticated;
grant select, insert, update, delete on public.image_generation_quota_requests to service_role;
create policy image_generation_quota_service_access on public.image_generation_quota_requests
  to service_role using (true) with check (true);

create function public.reserve_image_generation(
  p_user_id uuid, p_request_id uuid, p_word text, p_language text
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_word text := lower(btrim(regexp_replace(p_word, '\s+', ' ', 'g')));
  v_language text := lower(btrim(p_language));
  v_previous public.image_generation_quota_requests%rowtype;
  v_completed integer;
  v_total integer;
  v_reservation_id uuid;
begin
  if p_user_id is null or p_request_id is null
     or nullif(v_word, '') is null or nullif(v_language, '') is null then
    raise exception 'Missing image generation request fields' using errcode = '22023';
  end if;

  -- Serialize reservations and settlements for the same account, including its first request.
  perform pg_advisory_xact_lock(hashtextextended('image_generation_quota:' || p_user_id::text, 0));

  -- A crashed Edge worker cannot hold a slot indefinitely. This lease exceeds
  -- the worker's maximum lifetime; a new lease gets its own settlement token.
  delete from public.image_generation_quota_requests
   where user_id = p_user_id and not completed
     and reserved_at < clock_timestamp() - interval '15 minutes';

  select * into v_previous from public.image_generation_quota_requests
   where user_id = p_user_id and request_id = p_request_id;
  if found then
    if v_previous.word <> v_word or v_previous.language <> v_language then
      return jsonb_build_object('status', 'request_conflict');
    end if;
    return jsonb_build_object('status', case when v_previous.completed then 'completed' else 'in_progress' end);
  end if;

  if exists (select 1 from public.image_generation_quota_requests
             where user_id = p_user_id and word = v_word and language = v_language and not completed) then
    return jsonb_build_object('status', 'in_progress');
  end if;

  select count(*) filter (where completed), count(*) into v_completed, v_total
    from public.image_generation_quota_requests where user_id = p_user_id;
  if v_total >= 10 then
    return jsonb_build_object('status', case when v_completed >= 10 then 'quota_exhausted' else 'quota_busy' end);
  end if;

  insert into public.image_generation_quota_requests (user_id, request_id, word, language)
  values (p_user_id, p_request_id, v_word, v_language)
  returning reservation_id into v_reservation_id;
  return jsonb_build_object('status', 'reserved', 'reservation_id', v_reservation_id);
end;
$$;

create function public.finish_image_generation(
  p_user_id uuid, p_request_id uuid, p_reservation_id uuid, p_succeeded boolean
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  if p_user_id is null or p_request_id is null or p_reservation_id is null or p_succeeded is null then
    raise exception 'Missing image generation settlement fields' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('image_generation_quota:' || p_user_id::text, 0));
  if p_succeeded then
    -- An identical successful settlement can be retried after a lost RPC response.
    update public.image_generation_quota_requests set completed = true
     where user_id = p_user_id and request_id = p_request_id and reservation_id = p_reservation_id;
    return found;
  end if;

  -- A late failure cannot undo a successful settlement or a replacement lease.
  delete from public.image_generation_quota_requests
   where user_id = p_user_id and request_id = p_request_id and reservation_id = p_reservation_id and not completed;
  return not exists (select 1 from public.image_generation_quota_requests
                     where user_id = p_user_id and request_id = p_request_id);
end;
$$;

revoke all on function public.reserve_image_generation(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.finish_image_generation(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_image_generation(uuid, uuid, text, text) to service_role;
grant execute on function public.finish_image_generation(uuid, uuid, uuid, boolean) to service_role;

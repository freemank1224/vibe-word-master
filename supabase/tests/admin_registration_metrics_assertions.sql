begin;

do $$
declare
  registered_id uuid := gen_random_uuid();
  anonymous_id uuid := gen_random_uuid();
  initial jsonb := public.admin_registration_stats(1);
  snapshot jsonb;
  initial_total bigint := (initial->>'total')::bigint;
  initial_added bigint := (initial->'history'->0->>'added')::bigint;
  initial_removed bigint := (initial->'history'->0->>'removed')::bigint;
begin
  assert initial_total = (
    select count(*) from auth.users where deleted_at is null and not coalesce(is_anonymous, false)
  ), 'The seeded total matches Auth registered accounts';
  assert not has_function_privilege('anon', 'public.admin_registration_stats(integer)', 'execute');
  assert not has_function_privilege('authenticated', 'public.admin_registration_stats(integer)', 'execute');
  assert has_function_privilege('service_role', 'public.admin_registration_stats(integer)', 'execute');
  assert not has_schema_privilege('authenticated', 'admin_metrics_private', 'usage');
  assert jsonb_array_length(public.admin_registration_stats(365)->'history') = 365;
  assert jsonb_array_length(public.admin_registration_stats(1000)->'history') = 365;

  insert into auth.users (id, created_at, is_anonymous)
  values (registered_id, now(), false), (anonymous_id, now(), true);
  assert (public.admin_registration_stats(1)->>'total')::bigint = initial_total + 1,
    'Only registered accounts count';

  update auth.users set is_anonymous = false where id = anonymous_id;
  assert (public.admin_registration_stats(1)->>'total')::bigint = initial_total + 2,
    'An anonymous account counts when it registers';

  update auth.users set deleted_at = now() where id = registered_id;
  delete from auth.users where id in (registered_id, anonymous_id);
  snapshot := public.admin_registration_stats(1);
  assert (snapshot->>'total')::bigint = initial_total,
    'Soft-delete then hard-delete counts once, and direct hard-delete counts once';
  assert (snapshot->'history'->0->>'added')::bigint = initial_added + 2;
  assert (snapshot->'history'->0->>'removed')::bigint = initial_removed + 2;
end $$;

set local role service_role;
select public.admin_registration_stats(30) is not null as service_role_can_read;

rollback;

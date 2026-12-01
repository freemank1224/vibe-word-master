#!/usr/bin/env bash
# Run only in a fresh throwaway PostgreSQL, without a project connection.
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/../.." && pwd)"
container="vibe-image-quota-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$container" -e POSTGRES_PASSWORD=localtest \
  --health-cmd 'pg_isready -U postgres -h 127.0.0.1' --health-interval 1s \
  postgres:17-alpine >/dev/null
for _ in {1..60}; do
  [[ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" == healthy ]] && break
  sleep 1
done
[[ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" == healthy ]]
psql=(docker exec -i "$container" psql -Xq -v ON_ERROR_STOP=1 -U postgres)
"${psql[@]}" -c 'create database quota_test'
"${psql[@]}" -d quota_test <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
SQL
"${psql[@]}" -d quota_test < "$repo_dir/supabase/migrations/20261201111129_user_image_generation_quota.sql"
"${psql[@]}" -d quota_test < "$repo_dir/supabase/tests/image_generation_quota_assertions.sql"
echo 'Image generation quota and concurrent final-slot checks passed.'

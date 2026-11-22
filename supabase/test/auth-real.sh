#!/usr/bin/env bash
# Proves that accounts made by create_account() and passwords set by
# set_password() can really log in, using Supabase's own auth server (GoTrue)
# against a throwaway Postgres. Email confirmation stays ON and public sign-up
# OFF, as the strictest project settings would have them.
#
#   npm run test:auth
#
# Needs Postgres 16 binaries, Go, and access to proxy.golang.org (the auth
# server is built from source the first time and kept in ~/.cache/royalclub).
# Set GOTRUE_BIN to use a binary you already have, or GOTRUE_VERSION=master to
# test against the newest auth server (Supabase projects get updates over time).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
[ -n "$bin" ] || bin="$(dirname "$(command -v pg_ctl)")"
tmp="$(mktemp -d)"
port=$((50000 + RANDOM % 5000))
aport=$((55000 + RANDOM % 5000))
secret="$(openssl rand -hex 32)"
auth_pid=""
run_pg() { if [ "$(id -u)" = 0 ]; then chown -R postgres "$tmp"; su postgres -c "$*"; else bash -c "$*"; fi; }
cleanup() {
  [ -n "$auth_pid" ] && kill "$auth_pid" 2>/dev/null || true
  run_pg "'$bin/pg_ctl' -D '$tmp/data' -m immediate stop" >/dev/null 2>&1 || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT

# ---------------------------------------------------------------- auth server
version="${GOTRUE_VERSION:-v1.11.1-0.20261117161939-10ef10789d1e}"  # auth master, 17 Nov 2026
gotrue="${GOTRUE_BIN:-$HOME/.cache/royalclub/gotrue-$version}"
src="$HOME/.cache/royalclub/gotrue-src-$version"
if [ ! -x "$gotrue" ] || [ "$version" = master ]; then
  echo "Building Supabase auth (once)…"
  mkdir -p "$(dirname "$gotrue")"
  export GOPATH="$HOME/.cache/royalclub/go" GOFLAGS="-modcacherw -mod=mod"
  dir="$(go mod download -json "github.com/supabase/auth@$version" | sed -n 's/.*"Dir": "\(.*\)",/\1/p')"
  rm -rf "$src" && cp -r "$dir" "$src" && chmod -R u+w "$src"
  # The module download leaves out this nested fork; the upstream package works.
  sed -i '/internal\/forks\/godotenv/d' "$src/go.mod"
  (cd "$src" && go build -o "$gotrue" .)
fi

# ---------------------------------------------------------------- database
run_pg "'$bin/initdb' -D '$tmp/data' -U postgres -A trust >/dev/null"
run_pg "'$bin/pg_ctl' -D '$tmp/data' -o '-p $port -k $tmp -h 127.0.0.1' -l '$tmp/log' -w start >/dev/null"
psql_() { psql -h "$tmp" -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql_ <<'SQL'
create role supabase_auth_admin login noinherit createrole password 'root';
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth authorization supabase_auth_admin;
grant create on database postgres to supabase_auth_admin;
alter role supabase_auth_admin set search_path = auth;
create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema extensions to public;
SQL

export GOTRUE_DB_DRIVER=postgres DB_NAMESPACE=auth \
  DATABASE_URL="postgres://supabase_auth_admin:root@127.0.0.1:$port/postgres?sslmode=disable" \
  GOTRUE_JWT_SECRET="$secret" GOTRUE_JWT_AUD=authenticated GOTRUE_JWT_EXP=3600 \
  API_EXTERNAL_URL="http://127.0.0.1:$aport" GOTRUE_SITE_URL="http://127.0.0.1:8080" \
  GOTRUE_API_HOST=127.0.0.1 PORT=$aport \
  GOTRUE_DISABLE_SIGNUP=true GOTRUE_MAILER_AUTOCONFIRM=false GOTRUE_EXTERNAL_EMAIL_ENABLED=true \
  GOTRUE_LOG_LEVEL=error GOTRUE_DB_MIGRATIONS_PATH="${GOTRUE_MIGRATIONS:-$src/migrations}"
"$gotrue" migrate >"$tmp/migrate.log" 2>&1 || { cat "$tmp/migrate.log"; exit 1; }

# In a Supabase project the SQL Editor runs as "postgres", which may read and
# write auth tables. Give the local postgres the same, then install the schema.
psql_ -c "grant all on all tables in schema auth to postgres; grant usage on schema auth to authenticated, anon;"
psql_ -f "$here/../schema.sql"
psql_ -f "$here/../schema.sql"

"$gotrue" serve >"$tmp/auth.log" 2>&1 &
auth_pid=$!
api="http://127.0.0.1:$aport"
for _ in $(seq 50); do curl -sf "$api/health" >/dev/null 2>&1 && break; sleep 0.2; done
curl -sf "$api/health" >/dev/null || { cat "$tmp/auth.log"; exit 1; }

fail() { echo "FAIL: $*"; exit 1; }
login() { # login email password -> http status
  curl -s -o "$tmp/token.json" -w '%{http_code}' -X POST "$api/token?grant_type=password" \
    -H 'Content-Type: application/json' -d "{\"email\":\"$1\",\"password\":\"$2\"}"
}
as_user() { # as_user uuid sql -> runs sql as that logged-in user
  psql_ -At -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$1'; set local request.jwt.claims = '{\"sub\":\"$1\",\"role\":\"authenticated\"}'; $2; commit;"
}

# The first admin: an invite, then a login row written straight into the local
# database (in a real project this is Authentication → Add user).
psql_ <<'SQL'
insert into public.invites (email, role, name) values ('admin@example.com', 'admin', 'Admin');
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'admin@example.com',
  extensions.crypt('admin-pass-1', extensions.gen_salt('bf', 10)), now(),
  '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), '', '', '', '');
SQL
admin="$(psql_ -At -c "select id from public.profiles where email = 'admin@example.com' and role = 'admin'")"
[ -n "$admin" ] || fail "admin profile from invite"
[ "$(login admin@example.com admin-pass-1)" = 200 ] || { cat "$tmp/token.json"; fail "admin login"; }
echo "ok   the first admin logs in"

# Public sign-up is off, so the old way of making accounts is refused.
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$api/signup" -H 'Content-Type: application/json' -d '{"email":"x@example.com","password":"whatever-1"}')"
[ "$code" != 200 ] || fail "sign-up should be off"
echo "ok   public sign-up is refused"

# Admin creates a username account and a coach with an email.
as_user "$admin" "select public.create_account('andrei@cont.royalclub.ro', 'parola-buna-1', 'Andrei', 'viewer')" >/dev/null
as_user "$admin" "select public.create_account('Coach@Example.com', 'coach-pass-1', 'Ion', 'coach')" >/dev/null
[ "$(psql_ -At -c "select role from public.profiles where email = 'andrei@cont.royalclub.ro'")" = viewer ] || fail "viewer profile"
[ "$(psql_ -At -c "select role from public.profiles where email = 'coach@example.com'")" = coach ] || fail "coach profile"
[ "$(psql_ -At -c "select count(*) from public.invites")" = 0 ] || fail "invites used up"
[ "$(login andrei@cont.royalclub.ro parola-buna-1)" = 200 ] || { cat "$tmp/token.json"; fail "username account login"; }
grep -q '"access_token"' "$tmp/token.json" || fail "username account token"
token="$(sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p' "$tmp/token.json")"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$api/user" -H "Authorization: Bearer $token")" = 200 ] || fail "username account reads itself"
[ "$(login coach@example.com coach-pass-1)" = 200 ] || fail "coach login (email, any case)"
[ "$(login andrei@cont.royalclub.ro wrong-password)" = 400 ] || fail "wrong password refused"
echo "ok   accounts made in the app log in straight away (email confirmation is on)"

# Same login again: role changes, password stays.
out="$(as_user "$admin" "select public.create_account('andrei@cont.royalclub.ro', 'other-pass-99', '', 'coach')")"
echo "$out" | grep -q '"existed": true' || fail "existing account reported"
[ "$(psql_ -At -c "select role || ' ' || name from public.profiles where email = 'andrei@cont.royalclub.ro'")" = "coach Andrei" ] || fail "existing account role"
[ "$(login andrei@cont.royalclub.ro parola-buna-1)" = 200 ] || fail "existing password kept"
echo "ok   an existing login gets the new role and keeps its password"

# New password from the admin.
andrei="$(psql_ -At -c "select id from public.profiles where email = 'andrei@cont.royalclub.ro'")"
as_user "$admin" "select public.set_password('$andrei', 'noua-parola-2')" >/dev/null
[ "$(login andrei@cont.royalclub.ro noua-parola-2)" = 200 ] || fail "new password works"
[ "$(login andrei@cont.royalclub.ro parola-buna-1)" = 400 ] || fail "old password refused"
echo "ok   a password set by the admin works and the old one stops"

# A login made by sign-up while Confirm email was on cannot sign in until the
# admin gives it a new password.
psql_ <<'SQL'
insert into public.invites (email, role, name) values ('old@cont.royalclub.ro', 'coach', 'Old');
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'old@cont.royalclub.ro',
  extensions.crypt('old-pass-123', extensions.gen_salt('bf', 10)), null,
  '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), 'pending-token', '', '', '');
SQL
[ "$(login old@cont.royalclub.ro old-pass-123)" = 400 ] || fail "unconfirmed login refused"
grep -q 'email_not_confirmed' "$tmp/token.json" || { cat "$tmp/token.json"; fail "unconfirmed reason"; }
old="$(psql_ -At -c "select id from public.profiles where email = 'old@cont.royalclub.ro'")"
as_user "$admin" "select public.set_password('$old', 'fresh-pass-12')" >/dev/null
[ "$(login old@cont.royalclub.ro fresh-pass-12)" = 200 ] || { cat "$tmp/token.json"; fail "confirmed by the new password"; }
echo "ok   a new password from the admin also unlocks an unconfirmed login"

# Nobody else may do either.
coach="$(psql_ -At -c "select id from public.profiles where email = 'coach@example.com'")"
as_user "$coach" "select public.create_account('sneaky@example.com', 'sneaky-pass-1', '', 'admin')" >/dev/null 2>&1 && fail "coach created an account"
as_user "$coach" "select public.set_password('$admin', 'taken-over-1')" >/dev/null 2>&1 && fail "coach changed a password"
[ "$(login admin@example.com admin-pass-1)" = 200 ] || fail "admin password untouched"
code="$(psql_ -At -c "begin; set local role anon; select public.create_account('a@b.cd', 'anon-pass-11', '', 'admin'); commit;" 2>&1 || true)"
echo "$code" | grep -q "permission denied" || fail "logged-out visitor may not call create_account"
[ "$(psql_ -At -c "select count(*) from auth.users where email in ('sneaky@example.com', 'a@b.cd')")" = 0 ] || fail "refused accounts exist"
echo "ok   coaches and logged-out visitors are refused"

echo "ALL AUTH TESTS PASSED"

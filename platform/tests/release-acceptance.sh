#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
# Release Acceptance probes: run against the RELEASE stack (docker-compose.release.yml, no demo overlay) that
# .github/workflows/release-acceptance.yml has booted from images built at the commit under test.
# Prints "PASS <name>" or "FAIL <name>" per probe and exits non-zero when any probe failed. Needs curl and jq.
# Run from the repo root with docker/.env.local present and OPENTEA_IMAGE_PREFIX / OPENTEA_VERSION exported.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

command -v jq >/dev/null || { echo "jq is required"; exit 1; }
[ -f docker/.env.local ] || { echo "docker/.env.local is missing"; exit 1; }
# shellcheck disable=SC1091
set -a; source docker/.env.local; set +a

KC="${KC:-http://localhost:8080}"
WEB="${WEB:-http://localhost:3000}"
COMPOSE="docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml"
FAILED=0

ok() { echo "PASS $1"; }
bad() { echo "FAIL $1${2:+ ($2)}"; FAILED=1; }
# check <name> <actual> <expected>: values are compared, never printed (they may be secrets).
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "unexpected value"; fi; }
http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@"; }

wait_for() { # name, tries, command...: retry every 5 s
  local name="$1" tries="$2"; shift 2
  for _ in $(seq 1 "$tries"); do "$@" >/dev/null 2>&1 && return 0; sleep 5; done
  bad "$name" "not ready after $((tries * 5))s"; return 1
}
web_up() { [ "$(http_code "$WEB/api/health")" = 200 ]; }
realm_up() { [ "$(http_code "$KC/realms/agrimarket/.well-known/openid-configuration")" = 200 ]; }

# W3-01 probes ---------------------------------------------------------------------------------------------------
probe_compose_requires_secrets() {
  # Each variable removed on its own: compose stops at the first missing one. env -u keeps the shell value out of play,
  # and the env file given here replaces docker/.env.local for interpolation.
  local var out envfile="${TMPDIR:-/tmp}/release-acceptance-missing.env"
  for var in KEYCLOAK_CLIENT_SECRET AUTH_URL; do
    grep -v "^$var=" docker/.env.local > "$envfile"
    out="$(env -u "$var" docker compose --env-file "$envfile" -f docker/docker-compose.yml -f docker/docker-compose.release.yml config 2>&1 >/dev/null)"
    # Compose wraps long messages, so match the stable part only.
    case "$out" in *"Set $var in docker/.env.local"*) ok "compose config without $var prints the Set message";; *) bad "compose config without $var prints the Set message" "message not found";; esac
  done
  rm -f "$envfile"
}

probe_keycloak() {
  local log cmd token cid
  log="$($COMPOSE logs --no-color keycloak 2>&1)"
  case "$log" in *"Listening on"*) ok "keycloak log has Listening on";; *) bad "keycloak log has Listening on";; esac
  cmd="$(docker inspect -f '{{json .Config.Cmd}}' opentea-keycloak)"
  case "$log" in *"development mode"*) bad "keycloak runs start, not start-dev" "dev mode in log";; *)
    if [ "$cmd" = '["start","--import-realm"]' ]; then ok "keycloak runs start, not start-dev"; else bad "keycloak runs start, not start-dev" "unexpected command"; fi;; esac

  token="$(curl -sf --max-time 20 -d client_id=admin-cli -d grant_type=password \
    --data-urlencode "username=$KEYCLOAK_ADMIN" --data-urlencode "password=$KEYCLOAK_ADMIN_PASSWORD" \
    "$KC/realms/master/protocol/openid-connect/token" | jq -r '.access_token // empty')"
  if [ -z "$token" ]; then bad "keycloak admin login" "no token"; return; fi
  ok "keycloak admin login"
  local api="$KC/admin/realms/agrimarket"
  check "realm agrimarket has no users" "$(curl -sf -H "Authorization: Bearer $token" "$api/users" | jq -c '.')" "[]"
  cid="$(curl -sf -H "Authorization: Bearer $token" "$api/clients?clientId=nextjs-web" | jq -r '.[0].id // empty')"
  if [ -z "$cid" ]; then bad "client nextjs-web exists"; return; fi
  ok "client nextjs-web exists"
  check "nextjs-web secret equals KEYCLOAK_CLIENT_SECRET" \
    "$(curl -sf -H "Authorization: Bearer $token" "$api/clients/$cid/client-secret" | jq -r '.value // empty')" "$KEYCLOAK_CLIENT_SECRET"
  check "nextjs-web redirect URIs are exactly AUTH_URL/*" \
    "$(curl -sf -H "Authorization: Bearer $token" "$api/clients/$cid" | jq -c '.redirectUris')" "$(jq -nc --arg u "$AUTH_URL/*" '[$u]')"
}

probe_web() {
  check "web /api/health answers 200" "$(http_code "$WEB/api/health")" 200
  check "web /login answers 200" "$(http_code "$WEB/login")" 200
}

# Hooks for the next Release Acceptance tasks: each adds its probes here and keeps the PASS/FAIL line format.
probe_w3_02() { :; }   # W3-02
probe_w3_03() { :; }   # W3-03
probe_w3_04() { :; }   # W3-04
probe_w3_05() { :; }   # W3-05
probe_w3_07() { :; }   # W3-07

probe_compose_requires_secrets
wait_for "keycloak realm ready" 60 realm_up && wait_for "web ready" 60 web_up
probe_keycloak
probe_web
probe_w3_02; probe_w3_03; probe_w3_04; probe_w3_05; probe_w3_07

if [ "$FAILED" = 0 ]; then echo "Release Acceptance: all probes passed"; else echo "Release Acceptance: FAILED"; fi
exit "$FAILED"

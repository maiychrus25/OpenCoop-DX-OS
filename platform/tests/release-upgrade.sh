#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
# Release Acceptance, upgrade rehearsal: 1.45.0 (published images) -> the candidate build -> back to 1.45.0, following the
# "Upgrade notes" of CHANGELOG.md [1.46.0] and the upgrade and rollback blocks (block C, the release package) of README.md.
# Driven by .github/workflows/release-acceptance.yml, one phase per step, all on one Docker volume set:
#   install   1.45.0 from ghcr, seed one household, record its audit row (raw values)
#   prepare   notes, pre-upgrade: first admin, rotate the nextjs-web secret, delete demo users, realm settings
#   upgrade   block C with the candidate images: platform-init, migrate, platform-init, up
#   rollback  Rollback note: copy the rotated secret into the 1.45.0 environment, put 1.45.0 back
# Prints "PASS <name>" or "FAIL <name>" per probe and exits non-zero when any probe failed. Needs docker, curl, jq, openssl.
# Run from the repo root of the commit under test. OLD_DIR = checkout of tag v1.45.0 (the package an operator would hold).
# Environment: OPENTEA_VERSION and OPENTEA_IMAGE_PREFIX name the candidate images (as the boot job); RUNNER_TEMP holds
# secrets.txt (every generated secret, used to scrub the uploaded logs) and the per-phase compose logs.
# No secret is ever printed: values are compared, not echoed, and every generated one goes through record_secret.
# shellcheck disable=SC2329,SC2153  # functions reached through the trap and the case below; variables come from the state and env files
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

for tool in docker curl jq openssl; do command -v "$tool" >/dev/null || { echo "$tool is required"; exit 1; }; done
PHASE="${1:-}"
case "$PHASE" in install|prepare|upgrade|rollback) ;; *) echo "usage: $0 install|prepare|upgrade|rollback"; exit 2;; esac

OLD_DIR="${OLD_DIR:-release-1.45.0}"
OLD_VERSION=1.45.0
# The published 1.45.0 images live under opencoop-dx-os; the compose default prefix still says opentea-dx-os, where 1.45.0
# does not exist, so the 1.45.0 phases set the prefix explicitly.
OLD_PREFIX=ghcr.io/maiychrus25/opencoop-dx-os
NEW_VERSION="${OPENTEA_VERSION:?OPENTEA_VERSION (the candidate version) is required}"
NEW_PREFIX="${OPENTEA_IMAGE_PREFIX:?OPENTEA_IMAGE_PREFIX (the candidate image prefix) is required}"
TMP="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
SECRETS="$TMP/secrets.txt"
STATE="$TMP/upgrade-state.env"   # not uploaded
KC="${KC:-http://localhost:8080}"
WEB="${WEB:-http://localhost:3000}"
ADMIN_USER=upgrade_admin
HH_ID=hh_upg_1
SERVICES_TO_PULL="web disease-api postgres migrate dxos-scanner dxos-ingest dxos-lifecycle dxos-outbox dxos-agent dxos-telegram dxos-zalo"
FAILED=0

ok() { echo "PASS $1"; }
bad() { echo "FAIL $1${2:+ ($2)}"; FAILED=1; }
die() { echo "FAIL $1${2:+ ($2)}"; exit 1; }
# check <name> <actual> <expected>: values are compared, never printed (they may be secrets).
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "unexpected value"; fi; }
run() { "$@" || die "step failed: $1 ${2:-}"; }   # never the whole command line: it may carry a secret
http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@"; }
wait_for() { # name, tries, command...: retry every 5 s
  local name="$1" tries="$2"; shift 2
  for _ in $(seq 1 "$tries"); do "$@" >/dev/null 2>&1 && return 0; sleep 5; done
  die "$name" "not ready after $((tries * 5))s"
}
web_up() { [ "$(http_code "$WEB/api/health")" = 200 ]; }
realm_up() { [ "$(http_code "$KC/realms/agrimarket/.well-known/openid-configuration")" = 200 ]; }

# Same mask-and-record mechanism as the boot job: the runner hides the value, secrets.txt lets the artifact be scrubbed.
record_secret() { [ -n "$1" ] || return 0; echo "::add-mask::$1"; echo "$1" >> "$SECRETS"; }
rnd() { RND="$(openssl rand -hex 24)"; record_secret "$RND"; }   # sets RND in this shell; never call it inside $( )
set_env() { # file key value
  grep -v "^$2=" "$1" > "$1.tmp" || true; echo "$2=$3" >> "$1.tmp"; mv "$1.tmp" "$1"
}
load_env() {
  set -a
  # shellcheck source=/dev/null
  source "$1"
  set +a
}
save_state() { echo "$1=$2" >> "$STATE"; }
load_state() {
  [ -f "$STATE" ] || die "state file missing" "run the earlier phases first"
  set -a
  # shellcheck source=/dev/null
  source "$STATE"
  set +a
}

# One compose project (docker) and one set of volumes across all phases, as README block C says. Each stack is run from the
# folder of its own version, with that folder's compose files and docker/.env.local.
compose_old() {
  ( cd "$OLD_DIR" && OPENTEA_IMAGE_PREFIX="$OLD_PREFIX" OPENTEA_VERSION="$OLD_VERSION" \
    docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml "$@" )
}
compose_new() {
  OPENTEA_IMAGE_PREFIX="$NEW_PREFIX" OPENTEA_VERSION="$NEW_VERSION" \
    docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml "$@"
}
LOG_STACK=""
collect_logs() { # runs on exit, also after a failed phase: the containers of a phase do not survive the next one
  [ -n "$LOG_STACK" ] || return 0
  "compose_$LOG_STACK" logs --no-color --timestamps > "$TMP/upgrade-$PHASE-compose.log" 2>&1 || true
  "compose_$LOG_STACK" ps -a > "$TMP/upgrade-$PHASE-compose-ps.txt" 2>&1 || true
}
trap collect_logs EXIT

sql() { docker exec -i opentea-postgres sh -c 'psql -U "$POSTGRES_USER" -d agrimarket -v ON_ERROR_STOP=1 -tAq'; }
q() { printf '%s\n' "$1" | sql; }

# --- Keycloak admin REST API (the console click paths of the notes) ------------------------------------------------------
kc_token() {
  curl -sf --max-time 20 -d client_id=admin-cli -d grant_type=password \
    --data-urlencode "username=$KEYCLOAK_ADMIN" --data-urlencode "password=$KEYCLOAK_ADMIN_PASSWORD" \
    "$KC/realms/master/protocol/openid-connect/token" | jq -r '.access_token // empty'
}
kc() { # method path [curl args]: realm agrimarket
  local m="$1" p="$2" t; shift 2
  t="$(kc_token)"; [ -n "$t" ] || return 1
  curl -s --max-time 30 -X "$m" -H "Authorization: Bearer $t" -H 'Content-Type: application/json' "$@" "$KC/admin/realms/agrimarket$p"
}
client_id() { kc GET '/clients?clientId=nextjs-web' | jq -r '.[0].id // empty'; }

# --- Web login: the browser flow of Auth.js and Keycloak, driven by curl ------------------------------------------------
# Sets LOGIN_RESULT: ok | rejected (Keycloak showed its invalid-credentials message) | profile-form (accepted, then sent to the
# "update profile" form) | no-session (credentials accepted, the web made no
# session: what a wrong nextjs-web secret looks like) | flow:<stage> (the flow itself broke). LOGIN_ROLES holds the roles of the session.
web_login() { # user password
  local jar csrf auth_url page action cb session
  LOGIN_RESULT="flow:csrf"; LOGIN_ROLES="[]"
  jar="$(mktemp "$TMP/upgrade-jar.XXXXXX")"
  csrf="$(curl -s --max-time 20 -c "$jar" -b "$jar" "$WEB/api/auth/csrf" | jq -r '.csrfToken // empty')"
  [ -n "$csrf" ] || { rm -f "$jar"; return 1; }
  LOGIN_RESULT="flow:signin"
  auth_url="$(curl -s --max-time 20 -c "$jar" -b "$jar" -o /dev/null -w '%{redirect_url}' -d "csrfToken=$csrf" -d "callbackUrl=$WEB/" "$WEB/api/auth/signin/keycloak")"
  case "$auth_url" in "$KC/realms/agrimarket/protocol/openid-connect/auth"*) ;; *) rm -f "$jar"; return 1;; esac
  LOGIN_RESULT="flow:form"
  page="$(curl -sL --max-time 30 -c "$jar" -b "$jar" "$auth_url")"
  action="$(printf '%s' "$page" | grep -o 'action="[^"]*login-actions/authenticate[^"]*"' | head -1 | sed 's/^action="//; s/"$//; s/&amp;/\&/g')"
  [ -n "$action" ] || { rm -f "$jar"; return 1; }
  cb="$(curl -s --max-time 30 -c "$jar" -b "$jar" -o "$jar.body" -w '%{redirect_url}' \
    --data-urlencode "username=$1" --data-urlencode "password=$2" -d credentialId= "$action")"
  case "$cb" in
    "$WEB/api/auth/callback/keycloak"*) ;;
    *login-actions/required-action*)   # accepted, but Keycloak asks for something first
      if curl -sL --max-time 30 -c "$jar" -b "$jar" "$cb" | grep -q 'kc-update-profile-form'; then LOGIN_RESULT="profile-form"; else LOGIN_RESULT="flow:required-action"; fi
      rm -f "$jar" "$jar.body"; return 1;;
    "")   # no redirect: Keycloak shows its own message; only the invalid-credentials one is a refusal
      if grep -qE 'kc-feedback-text|input-error' "$jar.body"; then LOGIN_RESULT="rejected"; else LOGIN_RESULT="flow:credentials"; fi
      rm -f "$jar" "$jar.body"; return 1;;
    *) LOGIN_RESULT="flow:credentials"; rm -f "$jar" "$jar.body"; return 1;;
  esac
  rm -f "$jar.body"
  curl -s --max-time 30 -c "$jar" -b "$jar" -o /dev/null "$cb"
  session="$(curl -s --max-time 20 -c "$jar" -b "$jar" "$WEB/api/auth/session")"
  rm -f "$jar"
  if [ -n "$(printf '%s' "$session" | jq -r '.user.id // empty' 2>/dev/null)" ]; then
    LOGIN_RESULT=ok; LOGIN_ROLES="$(printf '%s' "$session" | jq -c '.user.roles // []')"; return 0
  fi
  LOGIN_RESULT="no-session"; return 1
}
expect_login_ok() { # name user password
  web_login "$2" "$3"
  if [ "$LOGIN_RESULT" = profile-form ]; then
    bad "$1" "the admin created by the README steps is asked to complete the profile (email, names) at first login"
  else
    check "$1" "$LOGIN_RESULT" ok
  fi
  check "$1: the session holds platform_admin" "$(printf '%s' "$LOGIN_ROLES" | jq 'index("platform_admin") != null')" true
}
demo_pw() { jq -r '.users[] | select(.username == "platform_admin") | .credentials[0].value // empty' "$OLD_DIR/docker/keycloak/realm-agrimarket.json"; }

# --- Audit probes ---------------------------------------------------------------------------------------------------------
chain_ok() { # name
  check "$1" "$(q 'select first_bad_id is null from audit.verify_chain()')" t
  check "$1: the chain holds events" "$(q 'select checked > 0 from audit.verify_chain()')" t
}
old_row_raw() { # name: the row written by 1.45.0 still holds the raw values
  check "$1" "$(q "select (new_data->>'phone') || '|' || (new_data->>'address') || '|' || (new_data->>'bank_bin') || '|' || (new_data->>'bank_account') || '|' || (new_data->>'bank_account_name') from audit.events where id = $OLD_EVENT_ID")" \
    '0900123456|12 Rehearsal Street|970436|0123456789|NGUYEN VAN A'
}
household_update() { # name phone account: a change after the platform-init of the candidate writes a redacted row
  local id
  q "update core.households set phone = '$2', bank_account = '$3' where id = '$HH_ID'" >/dev/null || die "$1" "update failed"
  id="$(q "select max(id) from audit.events where table_name = 'households' and row_id = '$HH_ID' and op = 'UPDATE'")"
  [ -n "$id" ] || die "$1" "no audit row"
  check "$1: all five personal fields are <redacted> in the new row" "$(q "select count(*) from audit.events e, jsonb_each_text(e.new_data) j where e.id = $id and j.key in ('phone','address','bank_bin','bank_account','bank_account_name') and j.value = '<redacted>'")" 5
  check "$1: the old image in the row is redacted too" "$(q "select old_data->>'phone' || '|' || (old_data->>'bank_account') from audit.events where id = $id")" '<redacted>|<redacted>'
  check "$1: _redacted_changed names phone and bank_account" "$(q "select (new_data->'_redacted_changed') = '[\"phone\",\"bank_account\"]'::jsonb from audit.events where id = $id")" t
}

assert_images() { # name stack-prefix version
  check "$1: web runs $3" "$(docker inspect -f '{{.Config.Image}}' opentea-web)" "$2-web:$3"
}
assert_keycloak_cmd() { # name expected-json
  check "$1" "$(docker inspect -f '{{json .Config.Cmd}}' opentea-keycloak)" "$2"
}

# ============================================ phases ===========================================================================
phase_install() {
  LOG_STACK=old
  [ -d "$OLD_DIR/docker" ] || die "$OLD_DIR is not a checkout of v$OLD_VERSION"
  local f="$OLD_DIR/docker/.env.local"
  # docker/.env.local of 1.45.0 from its own example, random secrets, same keys as the boot job. KEYCLOAK_CLIENT_SECRET stays the
  # example value: the dev realm of 1.45.0 fixes the nextjs-web secret to it, so an unrotated install looks exactly like this.
  cp "$OLD_DIR/docker/.env.local.example" "$f"
  rnd; local pg="$RND"
  set_env "$f" POSTGRES_PASSWORD "$pg"
  set_env "$f" DATABASE_URL "postgresql://agrimarket:$pg@postgres:5432/agrimarket"
  local k
  for k in AUTH_SECRET KEYCLOAK_ADMIN_PASSWORD HASURA_GRAPHQL_ADMIN_SECRET MINIO_ACCESS_KEY MINIO_SECRET_KEY N8N_ENCRYPTION_KEY DXOS_INTERNAL_GATEWAY_SECRET DXOS_TELEGRAM_CALLBACK_KEY DXOS_OUTBOX_SECRET DXOS_MQTT_INGEST_PASSWORD; do
    rnd; set_env "$f" "$k" "$RND"
  done
  rnd; local a="$RND"; rnd; local b="$RND"; rnd; local c="$RND"; rnd; local d="$RND"
  set_env "$f" DXOS_MQTT_DEVICES "TC:$a,LB:$b,ST:$c,BT:$d"
  set_env "$f" AUTH_URL "http://localhost:3000"
  set_env "$f" KC_PUBLIC_ISSUER "http://localhost:8080/realms/agrimarket"
  if grep -vE '^(#|$)' "$f" | grep -vqE '^[A-Za-z_][A-Za-z0-9_]*=' || grep -q 'add-mask' "$f"; then die "docker/.env.local of $OLD_VERSION is malformed"; fi
  load_env "$f"
  check "the 1.45.0 environment holds the example nextjs-web secret of its dev realm" "$KEYCLOAK_CLIENT_SECRET" \
    "$(jq -r '.clients[] | select(.clientId == "nextjs-web") | .secret' "$OLD_DIR/docker/keycloak/realm-agrimarket.json")"

  # README block C, first install: pull, postgres, platform-init, migrate, platform-init, up (ollama-init skipped: nothing probed needs it).
  # shellcheck disable=SC2086
  run compose_old pull $SERVICES_TO_PULL
  run compose_old up -d --wait postgres
  run compose_old run --rm platform-init
  run compose_old --profile tools run --rm migrate
  run compose_old run --rm platform-init
  run compose_old up -d --no-build
  wait_for "keycloak realm ready" 90 realm_up
  wait_for "web ready" 90 web_up
  assert_images "1.45.0 from the published images" "$OLD_PREFIX" "$OLD_VERSION"
  assert_keycloak_cmd "1.45.0 keycloak runs start-dev" '["start-dev","--import-realm"]'

  # Baseline: login works on the untouched 1.45.0 with a demo account (its password is read from the realm file, never printed).
  expect_login_ok "1.45.0: web login of the demo platform_admin works" platform_admin "$(demo_pw)"

  # One cooperative with one household holding phone, address and bank fields, written straight into the tables the way
  # platform/tests/seed-test.sh seeds them. The audit trigger of 1.45.0 stores the raw row: the "old row".
  q "insert into core.htx_profiles (id, name, address, crop_types, htx_code, updated_at) values ('htx_upg', 'HTX Upgrade', 'Rehearsal', '{\"Chè\"}', 'UPG', now());
     insert into core.households (id, name, phone, address, bank_bin, bank_account, bank_account_name, htx_profile_id, updated_at)
       values ('$HH_ID', 'Household UPG 1', '0900123456', '12 Rehearsal Street', '970436', '0123456789', 'NGUYEN VAN A', 'htx_upg', now());" >/dev/null \
    || die "seed failed"
  OLD_EVENT_ID="$(q "select max(id) from audit.events where table_name = 'households' and row_id = '$HH_ID' and op = 'INSERT'")"
  [ -n "$OLD_EVENT_ID" ] || die "the seed wrote no audit row"
  save_state OLD_EVENT_ID "$OLD_EVENT_ID"
  old_row_raw "1.45.0: the audit row of the household holds the raw values"
  chain_ok "1.45.0: audit.verify_chain reports no bad row"
}

phase_prepare() {
  LOG_STACK=old
  load_env "$OLD_DIR/docker/.env.local"; load_state
  local f="$OLD_DIR/docker/.env.local" cid s2 id username n

  # README, "first administrator", exactly as written (username and enabled only); the passwords come from the environment of the
  # step instead of the prompts. If the realm sends that user to an update-profile form, web_login reports it as profile-form.
  # The 5 s sleeps below keep kcadm's input open after the password: an end of input right after it can hang kcadm (issue #254).
  rnd; local admin_pw="$RND"; save_state ADMIN_PW "$admin_pw"
  # shellcheck disable=SC2016  # $KEYCLOAK_ADMIN and $KEYCLOAK_ADMIN_PASSWORD expand inside the container, on purpose
  run compose_old exec -T keycloak sh -c '{ printf "%s\n" "$KEYCLOAK_ADMIN_PASSWORD"; sleep 5; } | /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN"'
  run compose_old exec -T keycloak /opt/keycloak/bin/kcadm.sh create users -r agrimarket -s "username=$ADMIN_USER" -s enabled=true
  export ADMIN_PW="$admin_pw"
  # shellcheck disable=SC2016  # $ADMIN_PW expands inside the container, on purpose
  run compose_old exec -T -e ADMIN_PW keycloak sh -c '{ printf "%s\n%s\n" "$ADMIN_PW" "$ADMIN_PW"; sleep 5; } | /opt/keycloak/bin/kcadm.sh set-password -r agrimarket --username "$1"' _ "$ADMIN_USER"
  unset ADMIN_PW
  run compose_old exec -T keycloak /opt/keycloak/bin/kcadm.sh add-roles -r agrimarket --uusername "$ADMIN_USER" --rolename platform_admin
  expect_login_ok "1.45.0: web login of the new platform_admin works" "$ADMIN_USER" "$admin_pw"

  # Notes 1, "set KEYCLOAK_CLIENT_SECRET and AUTH_URL": AUTH_URL is already in the file (no trailing slash: README warning).
  case "$AUTH_URL" in */) bad "AUTH_URL has no trailing slash";; *) ok "AUTH_URL has no trailing slash";; esac
  set_env "$f" AUTH_URL "$AUTH_URL"

  # Notes 1, "Rotate the nextjs-web client secret: Clients, nextjs-web, Credentials, Regenerate": POST .../client-secret does the
  # same through the admin REST API. Until docker/.env.local holds the same value the web login fails (the notes say so).
  cid="$(client_id)"; [ -n "$cid" ] || die "client nextjs-web not found"
  s2="$(kc POST "/clients/$cid/client-secret" | jq -r '.value // empty')"
  [ -n "$s2" ] || die "the secret was not regenerated"
  record_secret "$s2"
  check "the console holds the regenerated nextjs-web secret" "$(kc GET "/clients/$cid/client-secret" | jq -r '.value // empty')" "$s2"
  web_login "$ADMIN_USER" "$admin_pw"
  check "after Regenerate, before docker/.env.local changes, the web login fails" "$LOGIN_RESULT" no-session
  # "Put the same value in KEYCLOAK_CLIENT_SECRET in docker/.env.local, then recreate web": $COMPOSE up -d --no-build web.
  set_env "$f" KEYCLOAK_CLIENT_SECRET "$s2"
  load_env "$f"
  run compose_old up -d --no-build web
  wait_for "web ready" 90 web_up
  expect_login_ok "with the rotated secret in docker/.env.local, the web login works again" "$ADMIN_USER" "$admin_pw"

  # Notes 2: delete the demo users (every account of the users list of the realm file) after the real platform_admin exists.
  n="$(jq '.users | length' "$OLD_DIR/docker/keycloak/realm-agrimarket.json")"
  check "the 1.45.0 realm file lists 20 demo users" "$n" 20
  for username in $(jq -r '.users[].username' "$OLD_DIR/docker/keycloak/realm-agrimarket.json"); do
    id="$(kc GET "/users?username=$username&exact=true" | jq -r '.[0].id // empty')"
    if [ -z "$id" ]; then bad "demo user $username exists"; continue; fi
    [ "$(kc DELETE "/users/$id" -o /dev/null -w '%{http_code}')" = 204 ] || bad "demo user $username deleted"
  done
  check "only the new platform_admin is left in the realm" "$(kc GET '/users?max=100' | jq -r '[.[].username] | join(",")')" "$ADMIN_USER"

  # Notes 3: the new realm settings, with the values of the notes (the realm file must hold the same).
  local realm_want events_want
  realm_want='{"bruteForceProtected":true,"permanentLockout":false,"failureFactor":5,"waitIncrementSeconds":60,"maxFailureWaitSeconds":900,"maxDeltaTimeSeconds":43200,"passwordPolicy":"length(6) and notUsername"}'
  events_want='{"eventsEnabled":true,"eventsExpiration":2592000,"adminEventsEnabled":true,"adminEventsDetailsEnabled":false}'
  check "docker/keycloak/realm-agrimarket.json holds the realm settings of the notes" \
    "$(jq -cS '{bruteForceProtected,permanentLockout,failureFactor,waitIncrementSeconds,maxFailureWaitSeconds,maxDeltaTimeSeconds,passwordPolicy}' docker/keycloak/realm-agrimarket.json)" "$(jq -cS . <<<"$realm_want")"
  check "docker/keycloak/realm-agrimarket.json holds the event settings of the notes" \
    "$(jq -cS '{eventsEnabled,eventsExpiration,adminEventsEnabled,adminEventsDetailsEnabled}' docker/keycloak/realm-agrimarket.json)" "$(jq -cS . <<<"$events_want")"
  # Realm settings, Security defenses (brute force) and Authentication, Policies (password policy): PUT of the realm.
  [ "$(kc PUT '' --data "$realm_want" -o /dev/null -w '%{http_code}')" = 204 ] || die "realm settings not saved"
  # Realm settings, Events: PUT /events/config, keeping the listeners and event types already there.
  [ "$(kc PUT /events/config --data "$(kc GET /events/config | jq -c --argjson w "$events_want" '. + $w')" -o /dev/null -w '%{http_code}')" = 204 ] || die "event settings not saved"
  check "the realm now holds the brute force and password policy settings" \
    "$(kc GET '' | jq -cS '{bruteForceProtected,permanentLockout,failureFactor,waitIncrementSeconds,maxFailureWaitSeconds,maxDeltaTimeSeconds,passwordPolicy}')" "$(jq -cS . <<<"$realm_want")"
  check "the realm now holds the event settings" \
    "$(kc GET /events/config | jq -cS '{eventsEnabled,eventsExpiration,adminEventsEnabled,adminEventsDetailsEnabled}')" "$(jq -cS . <<<"$events_want")"

  web_login platform_admin "$(demo_pw)"
  check "1.45.0: the deleted demo platform_admin is refused" "$LOGIN_RESULT" rejected
  expect_login_ok "1.45.0: the new platform_admin still signs in after the settings" "$ADMIN_USER" "$admin_pw"
}

phase_upgrade() {
  LOG_STACK=new
  load_state
  # README block C: the new package beside the old one; docker/.env.local comes from the old folder (never from the example).
  cp "$OLD_DIR/docker/.env.local" docker/.env.local
  load_env docker/.env.local
  check "docker/.env.local carries the rotated nextjs-web secret" "$(kc GET "/clients/$(client_id)/client-secret" | jq -r '.value // empty')" "$KEYCLOAK_CLIENT_SECRET"
  # block C: $COMPOSE stop web n8n; pull (skipped: the candidate images were built and loaded on this runner); up postgres;
  # platform-init; migrate; platform-init; up; restart hasura apisix.
  run compose_new stop web n8n
  run compose_new up -d --wait postgres
  run compose_new run --rm platform-init
  run compose_new --profile tools run --rm migrate
  run compose_new run --rm platform-init
  run compose_new up -d --no-build
  run compose_new restart hasura apisix
  wait_for "keycloak realm ready" 90 realm_up
  wait_for "web ready" 90 web_up

  assert_images "candidate" "$NEW_PREFIX" "$NEW_VERSION"
  assert_keycloak_cmd "the candidate keycloak runs start, not start-dev" '["start","--import-realm"]'
  # An existing install keeps its realm: the production realm (no users) was not imported over it.
  check "the existing realm is kept: only the new platform_admin is in it" "$(kc GET '/users?max=100' | jq -r '[.[].username] | join(",")')" "$ADMIN_USER"
  check "the nextjs-web secret is still the rotated one" "$(kc GET "/clients/$(client_id)/client-secret" | jq -r '.value // empty')" "$KEYCLOAK_CLIENT_SECRET"
  expect_login_ok "candidate: web login of the new platform_admin works" "$ADMIN_USER" "$ADMIN_PW"
  web_login platform_admin "$(demo_pw)"
  check "candidate: the deleted demo platform_admin is refused" "$LOGIN_RESULT" rejected

  # Audit redaction reached the existing database through platform-init.
  household_update "candidate: a household change" 0900654321 9876543210
  old_row_raw "candidate: the row written before the upgrade still holds the raw values"
  chain_ok "candidate: audit.verify_chain reports no bad row"
}

phase_rollback() {
  LOG_STACK=old
  load_state
  load_env docker/.env.local
  local new_secret="$KEYCLOAK_CLIENT_SECRET"
  # README, "Lùi về bản trước", block C: stop web and n8n, go to the folder of 1.45.0, put its images back, restart hasura and apisix.
  # CHANGELOG Rollback note: copy the new KEYCLOAK_CLIENT_SECRET into the docker/.env.local of the 1.45.x folder first. In this
  # order the 1.45.0 file already holds it (rotated there in phase 2), so the copy is not tested; phase 2 proves the note's claim.
  run compose_new stop web n8n
  set_env "$OLD_DIR/docker/.env.local" KEYCLOAK_CLIENT_SECRET "$new_secret"
  load_env "$OLD_DIR/docker/.env.local"
  run compose_old up -d --no-build
  run compose_old restart hasura apisix
  wait_for "keycloak realm ready" 90 realm_up
  wait_for "web ready" 90 web_up

  assert_images "rollback" "$OLD_PREFIX" "$OLD_VERSION"
  assert_keycloak_cmd "rollback: 1.45.0 runs keycloak in start-dev again" '["start-dev","--import-realm"]'
  expect_login_ok "rollback: web login of the new platform_admin works on 1.45.0" "$ADMIN_USER" "$ADMIN_PW"
  web_login platform_admin "$(demo_pw)"
  check "rollback: the deleted demo platform_admin is still refused (the database ignores the dev realm import)" "$LOGIN_RESULT" rejected
  old_row_raw "rollback: the row written before the upgrade still holds the raw values"
  check "rollback: the redacted row of the candidate keeps its redacted values" \
    "$(q "select (new_data->>'phone') || '|' || (new_data->>'bank_account') from audit.events where table_name = 'households' and row_id = '$HH_ID' and op = 'UPDATE' order by id limit 1")" '<redacted>|<redacted>'
  chain_ok "rollback: audit.verify_chain reports no bad row"
  # Documented behaviour (README, CHANGELOG Rollback note): block C runs the 1.45.x platform-init too (`up -d` starts the one-shot
  # service again), which restores the old audit.capture_row(): a household change on 1.45.0 is stored unredacted again.
  local id
  q "update core.households set phone = '0900777888', bank_account = '5555555555' where id = '$HH_ID'" >/dev/null || die "rollback: household update failed"
  id="$(q "select max(id) from audit.events where table_name = 'households' and row_id = '$HH_ID' and op = 'UPDATE'")"
  [ -n "$id" ] || die "rollback: the household change wrote no audit row"
  check "rollback: a household change on 1.45.0 is stored unredacted again, as the upgrade notes say (new image)" \
    "$(q "select (new_data->>'phone') || '|' || (new_data->>'address') || '|' || (new_data->>'bank_bin') || '|' || (new_data->>'bank_account') || '|' || (new_data->>'bank_account_name') from audit.events where id = $id")" \
    '0900777888|12 Rehearsal Street|970436|5555555555|NGUYEN VAN A'
  check "rollback: ... and the old image of that row is unredacted too" \
    "$(q "select (old_data->>'phone') || '|' || (old_data->>'bank_account') from audit.events where id = $id")" '0900654321|9876543210'
  check "rollback: ... and the row has no _redacted_changed" "$(q "select new_data ? '_redacted_changed' from audit.events where id = $id")" f
  chain_ok "rollback: audit.verify_chain reports no bad row after a change on 1.45.0"
}

case "$PHASE" in install) phase_install;; prepare) phase_prepare;; upgrade) phase_upgrade;; rollback) phase_rollback;; esac
if [ "$FAILED" = 0 ]; then echo "Upgrade rehearsal ($PHASE): all probes passed"; else echo "Upgrade rehearsal ($PHASE): FAILED"; fi
exit "$FAILED"

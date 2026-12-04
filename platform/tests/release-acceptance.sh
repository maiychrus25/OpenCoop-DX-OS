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

# W3-02 probes: production realm lockout, password policy, no demo accounts ---------------------------------------
# Login path: the browser login form with curl and a cookie jar against client nextjs-web (confidential, standard flow).
# The production realm JSON has no client with directAccessGrantsEnabled, so a password grant is not used and the realm
# is not weakened. A good login answers 302 to the redirect URI (never followed); a refused one answers 200 with the form.
# Keycloak 24 shows the same "Invalid username or password" for a locked user, so the lock itself is read from the
# attack-detection endpoint; the correct password being refused while locked is the behavioural proof.
RA_REALM="$KC/realms/agrimarket"
admin_token() { # fresh each time: the master token lives 60 s and the lockout probe waits longer
  curl -sf --max-time 20 -d client_id=admin-cli -d grant_type=password \
    --data-urlencode "username=$KEYCLOAK_ADMIN" --data-urlencode "password=$KEYCLOAK_ADMIN_PASSWORD" \
    "$KC/realms/master/protocol/openid-connect/token" | jq -r '.access_token // empty'
}
admin_api() { # method, path, [json body]: prints the HTTP status code only
  local method="$1" path="$2" body="${3:-}" args=()
  [ -n "$body" ] && args=(-H "Content-Type: application/json" -d "$body")
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X "$method" -H "Authorization: Bearer $(admin_token)" ${args[@]+"${args[@]}"} "$KC/admin/realms/agrimarket$path"
}
kc_login() { # username, password: prints "granted" or "refused"
  case "$(kc_login_step "$1" "$2")" in
    granted) echo granted ;;
    *) echo refused ;;
  esac
}
rand_secret() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24; }
user_lock_disabled() { curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$KC/admin/realms/agrimarket/attack-detection/brute-force/users/$1" | jq -r '.disabled'; }

RA_UID=""
ra_cleanup() { [ -n "$RA_UID" ] && admin_api DELETE "/users/$RA_UID" >/dev/null 2>&1; }

probe_w3_02() {
  local api="$KC/admin/realms/agrimarket" rname name good short uid realm
  # Numbers come from docker/keycloak/production/realm-agrimarket.json and CHANGELOG 1.46.0 (failureFactor 5, wait 60 s).
  realm="$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$api")"
  if [ -z "$realm" ]; then bad "keycloak realm settings readable" "no answer"; return; fi
  check "realm bruteForceProtected is true" "$(jq -r '.bruteForceProtected' <<<"$realm")" true
  check "realm permanentLockout is false" "$(jq -r '.permanentLockout' <<<"$realm")" false
  check "realm failureFactor is 5" "$(jq -r '.failureFactor' <<<"$realm")" 5
  check "realm waitIncrementSeconds is 60" "$(jq -r '.waitIncrementSeconds' <<<"$realm")" 60
  check "realm maxFailureWaitSeconds is 900" "$(jq -r '.maxFailureWaitSeconds' <<<"$realm")" 900
  check "realm maxDeltaTimeSeconds is 43200" "$(jq -r '.maxDeltaTimeSeconds' <<<"$realm")" 43200
  check "realm passwordPolicy is length(6) and notUsername" "$(jq -r '.passwordPolicy' <<<"$realm")" "length(6) and notUsername"
  check "realm eventsExpiration is 2592000" "$(jq -r '.eventsExpiration' <<<"$realm")" 2592000

  # No demo account: a dev-realm username neither exists nor logs in (random password; the real demo ones are never used).
  name=manager_tc
  check "demo user $name does not exist in the production realm" \
    "$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$api/users?username=$name&exact=true" | jq -c '.')" "[]"
  check "demo user $name cannot log in" "$(kc_login "$name" "$(rand_secret)")" refused

  # Throwaway user (the realm has none); deleted at the end of the probe.
  rname="ra-probe-$(rand_secret | head -c 8 | tr '[:upper:]' '[:lower:]')"
  good="Aa1-$(rand_secret)"
  short=12345
  if [ "$(admin_api POST /users "$(jq -nc --arg u "$rname" '{username:$u,enabled:true,emailVerified:true,email:($u+"@example.invalid"),firstName:"Release",lastName:"Acceptance"}')")" != 201 ]; then
    bad "throwaway user created" "admin API refused"; return
  fi
  uid="$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$api/users?username=$rname&exact=true" | jq -r '.[0].id // empty')"
  if [ -z "$uid" ]; then bad "throwaway user created" "id not found"; return; fi
  RA_UID="$uid"; trap 'ra_cleanup' EXIT   # delete the throwaway user even if the script dies mid-probe
  pw_body() { jq -nc --arg v "$1" '{type:"password",value:$v,temporary:false}'; }

  # Password policy: 5 characters and password = username are refused (400), a long random one is accepted (204).
  check "set-password 12345 is refused by the policy" "$(admin_api PUT "/users/$uid/reset-password" "$(pw_body "$short")")" 400
  check "set-password equal to the username is refused by the policy" "$(admin_api PUT "/users/$uid/reset-password" "$(pw_body "$rname")")" 400
  check "set-password with a long random value is accepted" "$(admin_api PUT "/users/$uid/reset-password" "$(pw_body "$good")")" 204
  check "throwaway user logs in with the correct password" "$(kc_login "$rname" "$good")" granted

  # Temporary lockout: failureFactor 5 wrong passwords lock the user for waitIncrementSeconds (60 s), not permanently.
  # Paced: the realm leaves quickLoginCheckMilliSeconds (1000) and minimumQuickLoginWaitSeconds (60) at the Keycloak defaults,
  # so failures less than 1 s apart would trip the quick-login lock early. 4 paced failures must not lock.
  for _ in 1 2 3 4; do kc_login "$rname" "wrong-$(rand_secret)" >/dev/null; sleep 1.5; done
  sleep 1
  check "user is not locked after 4 wrong passwords" "$(user_lock_disabled "$uid")" false
  kc_login "$rname" "wrong-$(rand_secret)" >/dev/null
  sleep 3   # brute-force bookkeeping is asynchronous
  check "user is locked after 5 wrong passwords" "$(user_lock_disabled "$uid")" true
  check "correct password is refused while locked" "$(kc_login "$rname" "$good")" refused
  # The wait is 60 s (under the 90 s limit), so wait it out rather than clearing the lock through the admin API.
  sleep 65
  for _ in $(seq 1 12); do [ "$(user_lock_disabled "$uid")" = false ] && break; sleep 5; done   # slack if the clock started late
  check "lock has expired after the wait" "$(user_lock_disabled "$uid")" false
  check "correct password is accepted again after the wait" "$(kc_login "$rname" "$good")" granted

  check "throwaway user deleted" "$(admin_api DELETE "/users/$uid")" 204
  RA_UID=""; trap - EXIT
}

# W3-24 probe: the browser flow asks the money roles for an OTP and does not ask a farmer or officer ----------------
# kc_login delegates here; reports where the flow leads after a correct password, read from the answer (Keycloak 24
# AuthenticationManager.redirectToRequiredActions: a user who still has to set up an authenticator gets a 302 to
# /login-actions/required-action?execution=CONFIGURE_TOTP, while the OTP form of a user who has one is the 200 answer itself):
#   granted    302 back to the client with a code (no OTP asked)
#   otp-setup  302 to the CONFIGURE_TOTP required action, and that page shows the authenticator form
#   otp-asked  200 with the code form
#   otp-granted  like otp-asked, and the code given as 3rd argument (a TOTP secret) was accepted: 302 back to the client with a code
#   other:<path>  anything else, with its path (never the query, which holds codes and session ids)
kc_login_step() { # username, password, [totp secret]
  local jar page action out code target body path
  jar="$(mktemp)"
  page="$(curl -s --max-time 20 -c "$jar" -b "$jar" -G "$RA_REALM/protocol/openid-connect/auth" \
    --data-urlencode client_id=nextjs-web --data-urlencode response_type=code --data-urlencode scope=openid \
    --data-urlencode state=release-acceptance --data-urlencode "redirect_uri=$AUTH_URL/release-acceptance")"
  action="$(printf '%s' "$page" | grep -o 'action="[^"]*"' | head -1 | sed -e 's/^action="//' -e 's/"$//' -e 's/&amp;/\&/g')"
  if [ -z "$action" ]; then rm -f "$jar"; echo "other:no-login-form"; return; fi
  out="$(curl -s -o "$jar.body" -w '%{http_code} %{redirect_url}' --max-time 20 -c "$jar" -b "$jar" \
    --data-urlencode "username=$1" --data-urlencode "password=$2" "$action")"
  code="${out%% *}"; target="${out#* }"; body="$(cat "$jar.body")"
  if [ "$code" = 302 ]; then
    case "$target" in
      "$AUTH_URL/release-acceptance"*code=*) echo granted ;;
      *"/login-actions/required-action"*"execution=CONFIGURE_TOTP"*)
        if curl -s --max-time 20 -c "$jar" -b "$jar" "$target" | grep -q 'name="totp"'; then echo otp-setup; else echo "other:required-action-without-totp-form"; fi ;;
      *) path="${target%%\?*}"; echo "other:302:$path" ;;
    esac
  elif [ "$code" = 200 ] && printf '%s' "$body" | grep -q 'name="otp"'; then
    if [ -z "${3:-}" ]; then echo otp-asked
    else
      action="$(printf '%s' "$body" | grep -o 'action="[^"]*"' | head -1 | sed -e 's/^action="//' -e 's/"$//' -e 's/&amp;/\&/g')"
      out="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 20 -c "$jar" -b "$jar" \
        --data-urlencode "otp=$(python3 -c 'import sys, time; sys.path.insert(0, "platform/tests"); import totp; print(totp.code(sys.argv[1].encode(), time.time()))' "$3")" "$action")"
      case "$out" in "302 $AUTH_URL/release-acceptance"*code=*) echo otp-granted ;; *) echo "other:otp-code-refused:${out%% *}" ;; esac
    fi
  else echo "other:$code"; fi
  rm -f "$jar" "$jar.body"
}
W324_UIDS=()
w324_cleanup() { local id; for id in ${W324_UIDS[@]+"${W324_UIDS[@]}"}; do admin_api DELETE "/users/$id" >/dev/null 2>&1; done; }
# w324_user <role> <password> [with-otp]: creates a throwaway user holding that realm role (an OTP credential too when asked) and sets
# W324_NAME to its name. Not run in a subshell, so W324_UIDS keeps the id for the cleanup.
W324_NAME=""; W324_SECRET=""
w324_user() {
  local role="$1" password="$2" name body role_json uid
  name="ra-otp-$role-$(rand_secret | head -c 6 | tr '[:upper:]' '[:lower:]')"
  body="$(jq -nc --arg u "$name" '{username:$u,enabled:true,emailVerified:true,email:($u+"@example.invalid"),firstName:"Release",lastName:"Acceptance"}')"
  W324_SECRET=""
  if [ -n "${3:-}" ]; then
    W324_SECRET="$(rand_secret)"
    body="$(jq -c --arg s "$W324_SECRET" '. + {credentials:[{type:"otp",userLabel:"release acceptance",secretData:({value:$s}|tojson),credentialData:({subType:"totp",digits:6,period:30,algorithm:"HmacSHA1",counter:0}|tojson)}]}' <<<"$body")"
  fi
  [ "$(admin_api POST /users "$body")" = 201 ] || return 1
  uid="$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$KC/admin/realms/agrimarket/users?username=$name&exact=true" | jq -r '.[0].id // empty')"
  [ -n "$uid" ] || return 1
  W324_UIDS+=("$uid")
  [ "$(admin_api PUT "/users/$uid/reset-password" "$(jq -nc --arg v "$password" '{type:"password",value:$v,temporary:false}')")" = 204 ] || return 1
  role_json="$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$KC/admin/realms/agrimarket/roles/$role")" || return 1
  [ "$(admin_api POST "/users/$uid/role-mappings/realm" "[$role_json]")" = 204 ] || return 1
  W324_NAME="$name"
}
probe_w3_24() {
  local role want password
  password="Aa1-$(rand_secret)"
  trap 'w324_cleanup' EXIT   # delete the throwaway users even if the script dies mid-probe
  for role in manager accountant platform_admin farmer officer; do
    case "$role" in farmer|officer) want=granted ;; *) want=otp-setup ;; esac
    if w324_user "$role" "$password"; then
      check "$role without an authenticator: the flow answers $want after the password" "$(kc_login_step "$W324_NAME" "$password")" "$want"
    else bad "throwaway $role user created"; fi
  done
  # A user who has an OTP is asked for the code, whatever the role (a farmer's OTP is optional, but once set it is used).
  for role in manager farmer; do
    if w324_user "$role" "$password" with-otp; then
      check "$role with an authenticator is asked for the code" "$(kc_login_step "$W324_NAME" "$password")" otp-asked
      check "$role with an authenticator is granted with the right code" "$(kc_login_step "$W324_NAME" "$password" "$W324_SECRET")" otp-granted
    else bad "throwaway $role user with OTP created"; fi
  done
  w324_cleanup; W324_UIDS=(); trap - EXIT
}

# W3-25 probe: first platform_admin creation via kcadm, TOTP setup, and lost-device TOTP reset runbook -----------
W325_UID=""
W325_NAME=""
# shellcheck disable=SC2329  # invoked via EXIT trap
w325_cleanup() {
  if [ -z "$W325_UID" ] && [ -n "$W325_NAME" ]; then
    W325_UID="$(curl -sf --max-time 20 -H "Authorization: Bearer $(admin_token)" "$KC/admin/realms/agrimarket/users?username=$W325_NAME&exact=true" | jq -r '.[0].id // empty')" || true
  fi
  if [ -n "$W325_UID" ]; then
    admin_api DELETE "/users/$W325_UID" >/dev/null 2>&1 || true
  fi
}
w325_attach_otp() { # uid, secret: attaches a TOTP credential via admin API and clears CONFIGURE_TOTP (simulates form enrollment)
  local body
  body="$(jq -nc --arg s "$2" '{enabled:true,requiredActions:[],credentials:[{type:"otp",userLabel:"release acceptance",secretData:({value:$s}|tojson),credentialData:({subType:"totp",digits:6,period:30,algorithm:"HmacSHA1",counter:0}|tojson)}]}')"
  admin_api PUT "/users/$1" "$body"
}
probe_w3_25() {
  local name password uid otp_id secret1 secret2
  name="ra-w325-$(rand_secret | head -c 8 | tr '[:upper:]' '[:lower:]')"
  password="Aa1-$(rand_secret)"
  W325_UID=""; W325_NAME="$name"
  trap 'w325_cleanup' EXIT

  # The 5 s sleeps below keep kcadm's input open after the password: an end of input right after it can hang kcadm (issue #254).
  # Configure kcadm credentials via container environment variables (no secret value in docker compose exec args).
  # shellcheck disable=SC2016  # $KEYCLOAK_ADMIN and $KEYCLOAK_ADMIN_PASSWORD expand inside the container
  if ! $COMPOSE exec -T -e KEYCLOAK_ADMIN -e KEYCLOAK_ADMIN_PASSWORD keycloak sh -c \
    '{ printf "%s\n" "$KEYCLOAK_ADMIN_PASSWORD"; sleep 5; } | /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN"' >/dev/null; then
    bad "W3-25 kcadm config credentials"; return
  fi
  ok "W3-25 kcadm config credentials"

  # Documented first platform_admin creation steps (README.md / docs/dev-setup.md): create user, stdin set-password, add-roles.
  if ! $COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh create users -r agrimarket -s "username=$name" -s enabled=true >/dev/null; then
    bad "W3-25 kcadm create platform_admin user"; return
  fi
  if ! { printf '%s\n%s\n' "$password" "$password"; sleep 5; } | $COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh set-password -r agrimarket --username "$name" >/dev/null; then
    bad "W3-25 kcadm set-password via stdin"; return
  fi
  if ! $COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh add-roles -r agrimarket --uusername "$name" --rolename platform_admin >/dev/null; then
    bad "W3-25 kcadm add-roles platform_admin"; return
  fi
  ok "W3-25 first platform_admin created via documented kcadm steps"

  check "W3-25 new platform_admin requires TOTP setup on first login" "$(kc_login_step "$name" "$password")" otp-setup

  uid="$($COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh get users -r agrimarket -q "username=$name" --fields id,username | jq -r --arg u "$name" '.[] | select(.username == $u) | .id' | head -n 1)"
  if [ -z "$uid" ]; then bad "W3-25 kcadm get users resolves user id"; return; fi
  W325_UID="$uid"
  ok "W3-25 kcadm get users resolves user id"

  secret1="$(rand_secret)"
  check "W3-25 initial OTP credential attached" "$(w325_attach_otp "$uid" "$secret1")" 204
  check "W3-25 platform_admin logs in with initial TOTP" "$(kc_login_step "$name" "$password" "$secret1")" otp-granted

  # Documented lost-device TOTP reset runbook: get users -> get credentials -> delete otp credential.
  uid="$($COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh get users -r agrimarket -q "username=$name" --fields id,username | jq -r --arg u "$name" '.[] | select(.username == $u) | .id' | head -n 1)"
  check "W3-25 reset step 1 (kcadm get users) finds user id" "$uid" "$W325_UID"
  otp_id="$($COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh get "users/$uid/credentials" -r agrimarket --fields id,type,userLabel | jq -r '.[] | select(.type == "otp") | .id' | head -n 1)"
  if [ -z "$otp_id" ]; then bad "W3-25 reset step 2 (kcadm get credentials) finds otp id"; return; fi
  ok "W3-25 reset step 2 (kcadm get credentials) finds otp id"
  if ! $COMPOSE exec -T keycloak /opt/keycloak/bin/kcadm.sh delete "users/$uid/credentials/$otp_id" -r agrimarket >/dev/null; then
    bad "W3-25 reset step 3 (kcadm delete otp credential)"; return
  fi
  ok "W3-25 reset step 3 (kcadm delete otp credential)"

  check "W3-25 after OTP reset, login requires TOTP setup again" "$(kc_login_step "$name" "$password")" otp-setup

  secret2="$(rand_secret)"
  while [ "$secret2" = "$secret1" ]; do secret2="$(rand_secret)"; done
  check "W3-25 new OTP credential attached after reset" "$(w325_attach_otp "$uid" "$secret2")" 204
  check "W3-25 platform_admin logs in with re-enrolled TOTP" "$(kc_login_step "$name" "$password" "$secret2")" otp-granted

  check "W3-25 throwaway platform_admin deleted" "$(admin_api DELETE "/users/$W325_UID")" 204
  W325_UID=""; W325_NAME=""; trap - EXIT
}

# Hooks for the next Release Acceptance tasks: each adds its probes here and keeps the PASS/FAIL line format.
probe_w3_03() { :; }   # W3-03
probe_w3_04() { :; }   # W3-04
probe_w3_05() { :; }   # W3-05
probe_w3_07() { :; }   # W3-07

probe_compose_requires_secrets
wait_for "keycloak realm ready" 60 realm_up && wait_for "web ready" 60 web_up
probe_keycloak
probe_web
probe_w3_02; probe_w3_03; probe_w3_04; probe_w3_05; probe_w3_07; probe_w3_24; probe_w3_25

if [ "$FAILED" = 0 ]; then echo "Release Acceptance: all probes passed"; else echo "Release Acceptance: FAILED"; fi
exit "$FAILED"

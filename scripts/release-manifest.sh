#!/usr/bin/env bash
# Copyright (c) 2026 OpenTea Developers
# Licensed under the MIT License. See LICENSE file in the project root for full license information.
#
# Release manifest (ADR 0007, decision 4): one JSON document that says exactly what a Release Acceptance run accepted:
# commit, version, images (reference, id, digest), applied schema, installed plugins and the value of every feature flag.
# Usage: scripts/release-manifest.sh --environment <name> --version <x.y.z> --commit <sha> [--tag <tag>]
#          [--ui-repo <owner/repo> --ui-commit <sha>] [--compose "<compose command>"] [--postgres-user <name>] > release-manifest.json
#   --compose   the command that reaches the running stack, default "docker compose"; add --env-file and -f flags to it as for
#               any other compose call (the workflow passes the same two files it booted with)
# Prints the JSON on stdout and nothing else; warnings and errors go to stderr.
#
# Exit codes and the empty-result rule: exit 1 on bad arguments, when the compose file set cannot be resolved (nothing is known),
# when a service of the ten has no image in the compose files, and when a container's Config.Image differs from the image reference
# of the compose config (the stack is not the one the compose files describe; both references are named on stderr, nothing else).
# Everything else the running stack should answer is best effort, because the manifest of a FAILED run is the one most worth having:
#   a service with no container (migrate is a one-shot run with --rm) gets its image reference from the compose file and its id and
#   repo_digest by looking that reference up (images[].source "image-ref"; "container" when the id comes from the container); when
#   the image is absent too, id and repo_digest are null;
#   a database that cannot be queried gives schema.latest_migration and schema.applied_count null and plugins null (never an
#   empty list, which means "fresh stack"). Each such gap prints a warning on stderr and the script still exits 0.
# Image identifiers: `docker inspect` reports a container's image as its image id. repo_digest is the first entry of RepoDigests,
#   or null when there is none. For an image that was pulled it names what the registry serves ("ghcr.io/...@sha256:..."). For an
#   image the acceptance job built and loaded it is a local name ("local/opentea-web@sha256:..." with the image id, seen on the CI
#   runner) or null, depending on the Docker image store: it is not a registry digest, and the `image` field shows which case it is.
# Flags: a list of {service, name, value, source}, one entry per allowlisted (service, name) pair. The value is read from the
#   running container's Config.Env when the service has a container (source "container", "" when the container lacks the name),
#   else from `compose config` (source "compose-config", "" when unset). A name set to the empty string and a name that is absent
#   both give "": the manifest does not tell them apart. Services are never merged.
# Secrets: the resolved compose JSON and every Config.Env array only ever travel through pipes into jq, which selects by name;
#   they are never a command-line argument, never echoed and never in a message. No image label and no connection string is read.
set -euo pipefail

# Ten release services (docker-compose.release.yml); the image of each is read from the resolved compose file.
SERVICES=(web disease-api postgres dxos-scanner migrate dxos-ingest dxos-agent dxos-telegram dxos-zalo dxos-outbox)
# Flag allowlist, service:NAME. Derived from the environment blocks of docker-compose.yml, .release.yml and .demo.yml: the
# feature, mode and security switches (DXOS_LABS, demo realm and demo data, strong-secret refusal, public rate limit, agent
# provider, external LLM switch, document classification, document lifecycle, HPDI-Mini assessment, money step-up, rejection audit,
# Workspace demo flag and deployment marker), never a key, token, password or URL.
FLAGS=(
  web:DXOS_LABS dxos-agent:DXOS_LABS
  web:DXOS_AGENT_PROVIDER dxos-agent:DXOS_AGENT_PROVIDER
  web:DXOS_EXTERNAL_LLM dxos-agent:DXOS_EXTERNAL_LLM
  web:DXOS_DOC_CLASSIFICATION
  web:DXOS_DOC_LIFECYCLE
  web:DXOS_HPDI_ASSESSMENT
  web:DXOS_MONEY_STEP_UP
  web:DXOS_REJECTION_AUDIT
  web:DXOS_APP_PUBLIC_LIMIT
  web:DXOS_WORKSPACE_DEMO web:DXOS_DEPLOYMENT web:DXOS_WORKSPACE_ENTITY_SEARCH
  web:DXOS_TWO_PERSON_MONEY web:DXOS_EMERGENCY_SELF_APPROVAL web:DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND
  web:DXOS_DEMO_REALM web:DXOS_DEMO_SELF_APPROVAL web:DXOS_STAFF_TASK_HANDOVER web:DXOS_WORKFLOW_RETRY web:DXOS_WORKFLOW_RUNS
  web:DXOS_CARE_TICKETS
  web:DXOS_QUICK_NOTES
  web:DXOS_DX_JOURNEY
  web:DXOS_ACTION_HUB
  web:DXOS_ANOMALY_DRILLDOWN
  web:DXOS_SOP_LINK
  keycloak:DXOS_DEMO_REALM
  dxos-cli:DXOS_ALLOW_DEMO_DATA
  mosquitto:DXOS_MQTT_REQUIRE_STRONG
  seaweedfs:DXOS_S3_REQUIRE_STRONG
)

usage() { echo "usage: release-manifest.sh --environment <name> --version <x.y.z> --commit <sha> [--tag <tag>] [--ui-repo <r> --ui-commit <sha>] [--compose \"<cmd>\"] [--postgres-user <name>]" >&2; exit 1; }
warn() { echo "release-manifest: $*" >&2; }

ENVIRONMENT="" VERSION="" COMMIT="" TAG="" UI_REPO="" UI_COMMIT="" COMPOSE_CMD="docker compose" PG_USER="agrimarket"
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || usage
  case "$1" in
    --environment) ENVIRONMENT="$2" ;;
    --version) VERSION="$2" ;;
    --commit) COMMIT="$2" ;;
    --tag) TAG="$2" ;;
    --ui-repo) UI_REPO="$2" ;;
    --ui-commit) UI_COMMIT="$2" ;;
    --compose) COMPOSE_CMD="$2" ;;
    --postgres-user) PG_USER="$2" ;;
    *) usage ;;
  esac
  shift 2
done
[ -n "$ENVIRONMENT" ] && [ -n "$VERSION" ] && [ -n "$COMMIT" ] || usage
{ [ -z "$UI_REPO" ] && [ -z "$UI_COMMIT" ]; } || { [ -n "$UI_REPO" ] && [ -n "$UI_COMMIT" ]; } || { echo "release-manifest: --ui-repo and --ui-commit go together" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "release-manifest: jq is required" >&2; exit 1; }

read -r -a COMPOSE <<<"$COMPOSE_CMD"

# All profiles, so the one-shot migrate service is in the resolved file. The JSON holds expanded secrets: it stays in this
# variable and only jq reads it, by key.
CONFIG="$("${COMPOSE[@]}" --profile '*' config --format json)" || { echo "release-manifest: compose config failed" >&2; exit 1; }
printf '%s' "$CONFIG" | jq -e '.services' >/dev/null || { echo "release-manifest: compose config has no services" >&2; exit 1; }

# Container id of a service, or nothing (a one-shot run with --rm leaves none). Prints only; sets no variable.
container_of() { local c; c="$("${COMPOSE[@]}" ps -a -q "$1" 2>/dev/null || true)"; printf '%s' "${c%%$'\n'*}"; }

IMAGES="[]"
for svc in "${SERVICES[@]}"; do
  ref="$(printf '%s' "$CONFIG" | jq -r --arg s "$svc" '.services[$s].image // empty')"
  [ -n "$ref" ] || { echo "release-manifest: service $svc has no image in the compose files" >&2; exit 1; }
  cid="$(container_of "$svc")"
  target="$ref" source="image-ref"
  if [ -n "$cid" ]; then
    # Only the id and the image reference are asked for: never the whole inspect document (it holds Config.Env).
    pair="$(docker inspect --format '{{.Image}} {{.Config.Image}}' "$cid")" || { echo "release-manifest: cannot inspect the container of $svc" >&2; exit 1; }
    target="${pair%% *}" cimage="${pair#* }" source="container"
    [ "$cimage" = "$ref" ] || { echo "release-manifest: $svc runs image $cimage but the compose files say $ref" >&2; exit 1; }
  fi
  id="" digests="null"
  if inspected="$(docker image inspect --format '{{.Id}} {{json .RepoDigests}}' "$target" 2>/dev/null)"; then
    id="${inspected%% *}"
    digests="${inspected#* }"
  else
    warn "no image information for $svc ($ref): id and repo_digest are null"
  fi
  IMAGES="$(printf '%s' "$IMAGES" | jq --arg s "$svc" --arg i "$ref" --arg id "$id" --arg src "$source" --argjson d "$digests" \
    '. + [{service: $s, image: $i, id: ($id | if . == "" then null else . end), repo_digest: ($d[0]? // null), source: $src}]')"
done

# Flags: one entry per allowlisted pair, value of that name only (selected by jq), "" when unset or absent.
FLAG_LIST="[]"
for entry in "${FLAGS[@]}"; do
  fsvc="${entry%%:*}" fname="${entry#*:}"
  cid="$(container_of "$fsvc")"
  if [ -n "$cid" ]; then
    src="container"
    val="$(docker inspect --format '{{json .Config.Env}}' "$cid" | jq -r --arg n "$fname" '((. // []) | map(select(startswith($n + "="))) | .[0] // "") | sub("^[^=]*="; "")')"
  else
    src="compose-config"
    val="$(printf '%s' "$CONFIG" | jq -r --arg s "$fsvc" --arg n "$fname" '(.services[$s].environment[$n] // "") | tostring')"
  fi
  FLAG_LIST="$(printf '%s' "$FLAG_LIST" | jq --arg s "$fsvc" --arg n "$fname" --arg v "$val" --arg src "$src" '. + [{service: $s, name: $n, value: $v, source: $src}]')"
done

# Applied migrations: Prisma's own table, public._prisma_migrations (platform/postgres/init/15-core-outbox.sql reads it too).
# Names start with a UTC timestamp, so max() is the latest.
LATEST="null" COUNT="null" PLUGINS="null"
psql_run() { "${COMPOSE[@]}" exec -T postgres psql -U "$PG_USER" -d agrimarket -At -F $'\t' -c "$1"; }
if row="$(psql_run "select coalesce(max(migration_name), ''), count(*) from public._prisma_migrations where finished_at is not null and rolled_back_at is null" 2>/dev/null)"; then
  LATEST="$(jq -n --arg n "${row%%$'\t'*}" 'if $n == "" then null else $n end')"
  COUNT="${row#*$'\t'}"
  case "$COUNT" in '' | *[!0-9]*) warn "unexpected migration count: schema is null"; LATEST="null" COUNT="null" ;; esac
else
  warn "cannot read public._prisma_migrations: schema is null"
fi
# Installed apps (plugins): platform.installed_apps (platform/postgres/init/05-apps.sql), one row per app.
if rows="$(psql_run "select id, version from platform.installed_apps order by id" 2>/dev/null)"; then
  PLUGINS="$(printf '%s\n' "$rows" | jq -R -s 'split("\n") | map(select(. != "") | split("\t") | {id: .[0], version: .[1]})')"
else
  warn "cannot read platform.installed_apps: plugins is null"
fi

jq -n \
  --arg generated_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg environment "$ENVIRONMENT" \
  --arg version "$VERSION" --arg commit "$COMMIT" --arg tag "$TAG" --arg ui_repo "$UI_REPO" --arg ui_commit "$UI_COMMIT" \
  --argjson images "$IMAGES" --argjson flags "$FLAG_LIST" --argjson latest "$LATEST" --argjson count "$COUNT" --argjson plugins "$PLUGINS" '
  {
    manifest_version: 1,
    generated_at: $generated_at,
    environment: $environment,
    core: {version: $version, commit: $commit, tag: ($tag | if . == "" then null else . end)},
    ui: (if $ui_repo == "" then null else {repo: $ui_repo, commit: $ui_commit} end),
    images: $images,
    schema: {latest_migration: $latest, applied_count: $count},
    plugins: $plugins,
    flags: $flags
  }'

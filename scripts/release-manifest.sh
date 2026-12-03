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
# Exit codes and the empty-result rule: exit 1 on bad arguments, or when the compose file set cannot be resolved (nothing is known).
# Everything the running stack should answer is best effort, because the manifest of a FAILED run is the one most worth having:
#   a service with no container (migrate is a one-shot run with --rm) still gets its image reference from the compose file, and
#   its id/repo_digest when that image is present; when the image is absent too, id and repo_digest are null;
#   a database that cannot be queried gives schema.latest_migration and schema.applied_count null and plugins null (never an
#   empty list, which means "fresh stack"). Each such gap prints a warning on stderr and the script still exits 0.
# Image identifiers: `docker inspect` reports a container's image as its image id (sha256 of the image config). RepoDigests is
#   empty for an image made by `docker build` or `docker load` (the acceptance job) so repo_digest is null there; an image that
#   was pulled has "repo@sha256:..." in RepoDigests (the upgrade rehearsal pulls the published 1.45.0 images).
# Secrets: flags are an allowlist of (service, name) pairs read from `compose config`; nothing else of the environment, no
#   image label, no `docker inspect` Env and no connection string is ever read into the output.
set -euo pipefail

# Ten release services (docker-compose.release.yml); the image of each is read from the resolved compose file.
SERVICES=(web disease-api postgres dxos-scanner migrate dxos-ingest dxos-agent dxos-telegram dxos-zalo dxos-outbox)
# Flag allowlist, service:NAME. Derived from the environment blocks of docker-compose.yml, .release.yml and .demo.yml: the
# feature, mode and security switches (DXOS_LABS, demo realm and demo data, strong-secret refusal, public rate limit, agent
# provider), never a key, token, password or URL. The first non-empty value among the services listed for a name is used.
FLAGS=(
  web:DXOS_LABS dxos-agent:DXOS_LABS
  web:DXOS_AGENT_PROVIDER dxos-agent:DXOS_AGENT_PROVIDER
  web:DXOS_APP_PUBLIC_LIMIT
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

IMAGES="[]"
for svc in "${SERVICES[@]}"; do
  ref="$(printf '%s' "$CONFIG" | jq -r --arg s "$svc" '.services[$s].image // empty')"
  [ -n "$ref" ] || { echo "release-manifest: service $svc has no image in the compose files" >&2; exit 1; }
  cid="$("${COMPOSE[@]}" ps -a -q "$svc" 2>/dev/null || true)"
  cid="${cid%%$'\n'*}"
  target="$ref"
  if [ -n "$cid" ]; then
    target="$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null || true)"
    [ -n "$target" ] || target="$ref"
  fi
  id="" digests="null"
  if inspected="$(docker image inspect --format '{{.Id}} {{json .RepoDigests}}' "$target" 2>/dev/null)"; then
    id="${inspected%% *}"
    digests="${inspected#* }"
  else
    warn "no image information for $svc ($ref): id and repo_digest are null"
  fi
  IMAGES="$(printf '%s' "$IMAGES" | jq --arg s "$svc" --arg i "$ref" --arg id "$id" --argjson d "$digests" \
    '. + [{service: $s, image: $i, id: ($id | if . == "" then null else . end), repo_digest: ($d[0]? // null)}]')"
done

# Flags: only the allowlisted keys of the named service; unset or absent is an empty string.
FLAG_OBJ="{}"
for entry in "${FLAGS[@]}"; do
  fsvc="${entry%%:*}" fname="${entry#*:}"
  FLAG_OBJ="$(jq -n --argjson cur "$FLAG_OBJ" --argjson cfg "$CONFIG" --arg s "$fsvc" --arg n "$fname" \
    '$cur | if has($n) and .[$n] != "" then . else . + {($n): (($cfg.services[$s].environment[$n] // "") | tostring)} end')"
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
  --argjson images "$IMAGES" --argjson flags "$FLAG_OBJ" --argjson latest "$LATEST" --argjson count "$COUNT" --argjson plugins "$PLUGINS" '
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

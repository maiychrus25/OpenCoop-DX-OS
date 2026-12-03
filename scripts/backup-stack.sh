#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/backup-stack.sh [--output-dir <dir>] [--object-store-dir <dir>]

Environment variables:
  BACKUP_DIR          Output directory (default: ./backups/dxos-backup-<UTC>)
  OBJECT_STORE_DIR    Optional SeaweedFS/MinIO directory to archive
  PG_DUMP_BIN         Override pg_dump binary (for testing/custom installs)
  DOCKER_COMPOSE_CMD  Optional compose command (e.g. "docker compose")
  PG_SERVICE          Compose postgres service name (default: postgres)
  PGHOST, PGPORT      Optional PostgreSQL host/port
  PGUSER              PostgreSQL user for agrimarket (default: agrimarket)
  AGRI_DB             Application database name (default: agrimarket)
  KEYCLOAK_DB         Keycloak database name (default: keycloak)
  KEYCLOAK_DB_USER    PostgreSQL user for keycloak DB (default: $PGUSER)
EOF
}

OUTPUT_DIR="${BACKUP_DIR:-}"
OBJECT_STORE_DIR="${OBJECT_STORE_DIR:-${MINIO_DATA_DIR:-}}"

while [ $# -gt 0 ]; do
  case "$1" in
    --output-dir)
      [ $# -ge 2 ] || { echo "Missing value for --output-dir" >&2; exit 2; }
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --object-store-dir)
      [ $# -ge 2 ] || { echo "Missing value for --object-store-dir" >&2; exit 2; }
      OBJECT_STORE_DIR="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

TIMESTAMP_COMPACT="$(date -u +%Y%m%dT%H%M%SZ)"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ -z "$OUTPUT_DIR" ]; then
  OUTPUT_DIR="./backups/dxos-backup-${TIMESTAMP_COMPACT}"
fi

mkdir -p "$OUTPUT_DIR"

PGUSER="${PGUSER:-agrimarket}"
AGRI_DB="${AGRI_DB:-agrimarket}"
KEYCLOAK_DB="${KEYCLOAK_DB:-keycloak}"
KEYCLOAK_DB_USER="${KEYCLOAK_DB_USER:-$PGUSER}"
PG_SERVICE="${PG_SERVICE:-postgres}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

run_pg_dump() {
  local db_user="$1"
  local db_name="$2"
  local out_file="$3"
  local -a cmd=()

  if [ -n "${PG_DUMP_BIN:-}" ]; then
    cmd=("$PG_DUMP_BIN")
  elif [ -n "${DOCKER_COMPOSE_CMD:-}" ]; then
    # Split DOCKER_COMPOSE_CMD into words intentionally so "docker compose" works.
    read -r -a compose_parts <<<"$DOCKER_COMPOSE_CMD"
    cmd=("${compose_parts[@]}" exec -T "$PG_SERVICE" pg_dump)
  else
    cmd=(pg_dump)
  fi

  local -a args=(--format=custom --no-owner --no-acl -U "$db_user")
  if [ -n "${PGHOST:-}" ]; then
    args+=(-h "$PGHOST")
  fi
  if [ -n "${PGPORT:-}" ]; then
    args+=(-p "$PGPORT")
  fi
  args+=(--file="$out_file" "$db_name")

  "${cmd[@]}" "${args[@]}"
}

compute_sha256() {
  local target="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$target" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$target" | awk '{print $1}'
  else
    echo "Neither sha256sum nor shasum is available" >&2
    exit 1
  fi
}

echo "[backup] Dumping PostgreSQL database: $AGRI_DB"
run_pg_dump "$PGUSER" "$AGRI_DB" "$OUTPUT_DIR/agrimarket.dump"

echo "[backup] Dumping PostgreSQL database: $KEYCLOAK_DB"
run_pg_dump "$KEYCLOAK_DB_USER" "$KEYCLOAK_DB" "$OUTPUT_DIR/keycloak.dump"

echo "[backup] Archiving MinIO/S3 metadata"
"$PYTHON_BIN" - "$OUTPUT_DIR/minio-metadata.json" "${OBJECT_STORE_DIR:-}" "${MINIO_ENDPOINT:-minio:9000}" "$CREATED_AT" <<'PY'
import json
import os
import sys

out_path, store_dir, endpoint, created_at = sys.argv[1:5]
entries = []
if store_dir and os.path.isdir(store_dir):
    for root, _, files in os.walk(store_dir):
        for name in sorted(files):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, store_dir).replace(os.sep, "/")
            entries.append({"path": rel, "sizeBytes": os.path.getsize(full)})
entries.sort(key=lambda item: item["path"])

payload = {
    "schemaVersion": "wp23-object-store-metadata-v1",
    "capturedAt": created_at,
    "endpoint": endpoint,
    "sourceDirPresent": bool(store_dir and os.path.isdir(store_dir)),
    "objectCount": len(entries),
    "objects": entries,
}
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(payload, fh, indent=2)
    fh.write("\n")
PY

if [ -n "$OBJECT_STORE_DIR" ] && [ -d "$OBJECT_STORE_DIR" ]; then
  tar -czf "$OUTPUT_DIR/minio-metadata.tar.gz" -C "$OBJECT_STORE_DIR" .
else
  tar -czf "$OUTPUT_DIR/minio-metadata.tar.gz" -C "$OUTPUT_DIR" "minio-metadata.json"
fi

GIT_SHA="unknown"
if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  GIT_SHA="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
fi

SHA_AGRI="$(compute_sha256 "$OUTPUT_DIR/agrimarket.dump")"
SHA_KC="$(compute_sha256 "$OUTPUT_DIR/keycloak.dump")"
SHA_MINIO_JSON="$(compute_sha256 "$OUTPUT_DIR/minio-metadata.json")"
SHA_MINIO_TAR="$(compute_sha256 "$OUTPUT_DIR/minio-metadata.tar.gz")"

"$PYTHON_BIN" - "$OUTPUT_DIR" "$CREATED_AT" "$GIT_SHA" \
  "$SHA_AGRI" "$SHA_KC" "$SHA_MINIO_JSON" "$SHA_MINIO_TAR" <<'PY'
import json
import os
import sys

(
    out_dir,
    created_at,
    git_sha,
    sha_agri,
    sha_kc,
    sha_minio_json,
    sha_minio_tar,
) = sys.argv[1:8]

artifacts = [
    ("agrimarket.dump", sha_agri),
    ("keycloak.dump", sha_kc),
    ("minio-metadata.json", sha_minio_json),
    ("minio-metadata.tar.gz", sha_minio_tar),
]

files = [
    {
        "path": rel_path,
        "sha256": digest,
        "sizeBytes": os.path.getsize(os.path.join(out_dir, rel_path)),
    }
    for rel_path, digest in artifacts
]

manifest = {
    "schemaVersion": "wp23-backup-v1",
    "createdAt": created_at,
    "gitSha": git_sha,
    "databases": ["agrimarket", "keycloak"],
    "files": files,
    "pilotTargets": {
        "rpoHours": 24,
        "rtoHours": 2,
        "status": "pilot_reference_target_not_sla",
    },
}

manifest_path = os.path.join(out_dir, "manifest.json")
with open(manifest_path, "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, indent=2)
    fh.write("\n")
PY

echo "[backup] Backup complete: $OUTPUT_DIR/manifest.json"

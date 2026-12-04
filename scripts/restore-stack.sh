#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/restore-stack.sh --backup-dir <dir> --confirm-non-production [--allow-emergency-dr-drill] [--report-file <path>]

Safety gates:
  --confirm-non-production    Required on every invocation.
  --allow-emergency-dr-drill  Required when DXOS_ENV=production or APP_ENV=production.

Environment variables:
  PG_RESTORE_BIN      Override pg_restore binary (for testing/custom installs)
  PSQL_BIN            Override psql binary (for testing/custom installs)
  DOCKER_COMPOSE_CMD  Optional compose command (e.g. "docker compose")
  PG_SERVICE          Compose postgres service name (default: postgres)
  PGHOST, PGPORT      Optional PostgreSQL host/port
  PGUSER              PostgreSQL user for agrimarket (default: agrimarket)
  AGRI_DB             Application database name (default: agrimarket)
  KEYCLOAK_DB         Keycloak database name (default: keycloak)
  KEYCLOAK_DB_USER    PostgreSQL user for keycloak DB (default: $PGUSER)
EOF
}

BACKUP_DIR=""
CONFIRM_NON_PRODUCTION=0
ALLOW_EMERGENCY_DR_DRILL=0
REPORT_FILE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --backup-dir)
      [ $# -ge 2 ] || { echo "Missing value for --backup-dir" >&2; exit 2; }
      BACKUP_DIR="$2"
      shift 2
      ;;
    --confirm-non-production)
      CONFIRM_NON_PRODUCTION=1
      shift
      ;;
    --allow-emergency-dr-drill)
      ALLOW_EMERGENCY_DR_DRILL=1
      shift
      ;;
    --report-file)
      [ $# -ge 2 ] || { echo "Missing value for --report-file" >&2; exit 2; }
      REPORT_FILE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      if [ -z "$BACKUP_DIR" ] && [ "${1#-}" = "$1" ]; then
        BACKUP_DIR="$1"
        shift
      else
        echo "Unknown argument: $1" >&2
        usage >&2
        exit 2
      fi
      ;;
  esac
done

if [ "$CONFIRM_NON_PRODUCTION" -ne 1 ]; then
  echo "Refusing to restore: --confirm-non-production is required." >&2
  exit 2
fi

if [ "${DXOS_ENV:-}" = "production" ] || [ "${APP_ENV:-}" = "production" ]; then
  if [ "$ALLOW_EMERGENCY_DR_DRILL" -ne 1 ]; then
    echo "Refusing to restore in production environment without --allow-emergency-dr-drill." >&2
    exit 3
  fi
fi

if [ -z "$BACKUP_DIR" ] || [ ! -d "$BACKUP_DIR" ]; then
  echo "Backup directory does not exist: ${BACKUP_DIR:-<empty>}" >&2
  exit 4
fi

MANIFEST_PATH="$BACKUP_DIR/manifest.json"
if [ ! -f "$MANIFEST_PATH" ]; then
  echo "Missing manifest.json in $BACKUP_DIR" >&2
  exit 4
fi

if [ -z "$REPORT_FILE" ]; then
  REPORT_FILE="$BACKUP_DIR/recovery-report.json"
fi

PGUSER="${PGUSER:-agrimarket}"
AGRI_DB="${AGRI_DB:-agrimarket}"
KEYCLOAK_DB="${KEYCLOAK_DB:-keycloak}"
KEYCLOAK_DB_USER="${KEYCLOAK_DB_USER:-$PGUSER}"
PG_SERVICE="${PG_SERVICE:-postgres}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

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

echo "[restore] Verifying manifest and SHA-256 checksums before touching databases"
MANIFEST_LIST="$("$PYTHON_BIN" - "$BACKUP_DIR" "$MANIFEST_PATH" <<'PY'
import json
import os
import sys

backup_dir, manifest_path = sys.argv[1:3]
with open(manifest_path, "r", encoding="utf-8") as fh:
    manifest = json.load(fh)

files = manifest.get("files")
if not isinstance(files, list) or not files:
    raise SystemExit("manifest.json has no files entries")

seen = set()
backup_real = os.path.realpath(backup_dir)
for entry in files:
    rel = entry.get("path")
    expected = entry.get("sha256")
    if not isinstance(rel, str) or not rel or os.path.isabs(rel):
        raise SystemExit(f"Invalid relative path in manifest: {rel!r}")
    if not isinstance(expected, str) or len(expected) != 64:
        raise SystemExit(f"Invalid sha256 in manifest for {rel!r}")
    full = os.path.realpath(os.path.join(backup_dir, rel))
    if not (full == backup_real or full.startswith(backup_real + os.sep)):
        raise SystemExit(f"Path traversal blocked: {rel!r}")
    if not os.path.isfile(full):
        raise SystemExit(f"Missing backup file: {rel!r}")
    seen.add(rel)
    print(f"{rel}\t{expected}")

for required in ("agrimarket.dump", "keycloak.dump"):
    if required not in seen:
        raise SystemExit(f"Missing required dump entry in manifest: {required}")
PY
)" || { echo "Manifest validation failed." >&2; exit 4; }

while IFS=$'\t' read -r rel_path expected_sha; do
  actual_sha="$(compute_sha256 "$BACKUP_DIR/$rel_path")"
  if [ "$actual_sha" != "$expected_sha" ]; then
    echo "Checksum mismatch for $rel_path: expected $expected_sha, got $actual_sha" >&2
    exit 4
  fi
done <<<"$MANIFEST_LIST"

echo "[restore] All manifest checksums verified"

START_EPOCH="$("$PYTHON_BIN" -c 'import time; print(f"{time.monotonic():.6f}")')"

run_pg_restore() {
  local db_user="$1"
  local db_name="$2"
  local dump_file="$3"
  local -a cmd=()

  if [ -n "${PG_RESTORE_BIN:-}" ]; then
    cmd=("$PG_RESTORE_BIN")
  elif [ -n "${DOCKER_COMPOSE_CMD:-}" ]; then
    read -r -a compose_parts <<<"$DOCKER_COMPOSE_CMD"
    cmd=("${compose_parts[@]}" exec -T "$PG_SERVICE" pg_restore)
  else
    cmd=(pg_restore)
  fi

  local -a args=(--clean --if-exists --no-owner --no-acl -U "$db_user")
  if [ -n "${PGHOST:-}" ]; then
    args+=(-h "$PGHOST")
  fi
  if [ -n "${PGPORT:-}" ]; then
    args+=(-p "$PGPORT")
  fi
  args+=(-d "$db_name" "$dump_file")

  "${cmd[@]}" "${args[@]}"
}

run_psql_verify() {
  local db_user="$1"
  local db_name="$2"
  local -a cmd=()

  if [ -n "${PSQL_BIN:-}" ]; then
    cmd=("$PSQL_BIN")
  elif [ -n "${DOCKER_COMPOSE_CMD:-}" ]; then
    read -r -a compose_parts <<<"$DOCKER_COMPOSE_CMD"
    cmd=("${compose_parts[@]}" exec -T "$PG_SERVICE" psql)
  else
    cmd=(psql)
  fi

  local -a args=(-U "$db_user")
  if [ -n "${PGHOST:-}" ]; then
    args+=(-h "$PGHOST")
  fi
  if [ -n "${PGPORT:-}" ]; then
    args+=(-p "$PGPORT")
  fi
  args+=(-d "$db_name" -v ON_ERROR_STOP=1 -At -F '|' -c "SELECT * FROM audit.verify_chain();")

  "${cmd[@]}" "${args[@]}"
}

echo "[restore] Restoring database: $AGRI_DB"
run_pg_restore "$PGUSER" "$AGRI_DB" "$BACKUP_DIR/agrimarket.dump"

echo "[restore] Restoring database: $KEYCLOAK_DB"
run_pg_restore "$KEYCLOAK_DB_USER" "$KEYCLOAK_DB" "$BACKUP_DIR/keycloak.dump"

echo "[restore] Verifying audit.events hash chain via audit.verify_chain()"
VERIFY_OUT="$(run_psql_verify "$PGUSER" "$AGRI_DB")" || {
  echo "audit.verify_chain() query failed" >&2
  exit 5
}

AUDIT_CHECKED="$("$PYTHON_BIN" - "$VERIFY_OUT" <<'PY'
import sys

raw = sys.argv[1].strip()
if not raw:
    raise SystemExit("Empty output from audit.verify_chain()")
first_line = raw.splitlines()[0].strip()
parts = first_line.split("|")
if len(parts) != 2:
    raise SystemExit(f"Unexpected audit.verify_chain() row format: {first_line!r}")
checked_str, first_bad_id = parts[0].strip(), parts[1].strip()
if not checked_str.isdigit():
    raise SystemExit(f"Invalid checked count from audit.verify_chain(): {checked_str!r}")
if first_bad_id and first_bad_id.upper() != "NULL":
    raise SystemExit(f"Audit hash chain verification failed at event id {first_bad_id}")
print(checked_str)
PY
)" || { echo "Audit hash chain verification failed." >&2; exit 5; }

END_EPOCH="$("$PYTHON_BIN" -c 'import time; print(f"{time.monotonic():.6f}")')"
RESTORED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

"$PYTHON_BIN" - "$BACKUP_DIR" "$MANIFEST_PATH" "$REPORT_FILE" \
  "$START_EPOCH" "$END_EPOCH" "$RESTORED_AT" "$AUDIT_CHECKED" <<'PY'
from datetime import datetime, timezone
import json
import os
import sys

backup_dir, manifest_path, report_file, start_s, end_s, restored_at, audit_checked = sys.argv[1:8]

with open(manifest_path, "r", encoding="utf-8") as fh:
    manifest = json.load(fh)

created_at_str = manifest.get("createdAt", restored_at)
created_dt = datetime.fromisoformat(created_at_str.replace("Z", "+00:00"))
restored_dt = datetime.fromisoformat(restored_at.replace("Z", "+00:00"))
rpo_seconds = max(0.0, round((restored_dt - created_dt).total_seconds(), 3))
rto_seconds = max(0.0, round(float(end_s) - float(start_s), 3))

report = {
    "schemaVersion": "wp23-recovery-report-v1",
    "backupDir": os.path.abspath(backup_dir),
    "manifestCreatedAt": created_at_str,
    "restoredAt": restored_at,
    "gitSha": manifest.get("gitSha", "unknown"),
    "rtoSeconds": rto_seconds,
    "rpoSeconds": rpo_seconds,
    "auditChainChecked": int(audit_checked),
    "auditChainVerified": True,
    "targetClassification": "pilot_reference_target_not_sla",
    "pilotTargets": manifest.get(
        "pilotTargets",
        {
            "rpoHours": 24,
            "rtoHours": 2,
            "status": "pilot_reference_target_not_sla",
        },
    ),
}

os.makedirs(os.path.dirname(os.path.abspath(report_file)), exist_ok=True)
with open(report_file, "w", encoding="utf-8") as fh:
    json.dump(report, fh, indent=2)
    fh.write("\n")
PY

echo "[restore] Restore & audit verification complete: $REPORT_FILE"

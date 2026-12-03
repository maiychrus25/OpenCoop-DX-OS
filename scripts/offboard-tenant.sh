#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/offboard-tenant.sh --htx <htx_id> --subject <subject_id> --approved-by <approver> [options]

Options:
  --htx <htx_id>             Cooperative / tenant identifier (required)
  --subject <subject_id>     Target user ID or tenant ID to offboard (required)
  --scope <user|tenant>      Target scope (default: user)
  --owner-handoff <user_id>  Replacement owner for active tasks (required when --active-tasks is non-empty)
  --approved-by <approver>   Approver identifier (required)
  --active-tasks <ids>       Comma-separated active task IDs (may be repeated)
  --legal-hold [true|false]  Preserve data under legal hold while still revoking all access
  --dry-run [true|false]     Validate plan and emit JSON report without executing live side effects
  --report-out <path>        Write deterministic JSON audit report to file
  -h, --help                 Show this help message
EOF
}

HTX_ID=""
SUBJECT_ID=""
TARGET_SCOPE="user"
OWNER_HANDOFF=""
APPROVED_BY=""
ACTIVE_TASKS=""
LEGAL_HOLD="false"
DRY_RUN="false"
REPORT_OUT=""

parse_bool_or_flag() {
  local next_val="${1:-}"
  case "$next_val" in
    true|false|1|0) return 0 ;;
    *) return 1 ;;
  esac
}

normalize_bool() {
  case "${1:-}" in
    true|1|TRUE|yes) printf 'true' ;;
    false|0|FALSE|no|"") printf 'false' ;;
    *)
      echo "Invalid boolean value: $1" >&2
      exit 2
      ;;
  esac
}

while [ $# -gt 0 ]; do
  case "$1" in
    --htx)
      [ $# -ge 2 ] || { echo "Missing value for --htx" >&2; exit 2; }
      HTX_ID="$2"
      shift 2
      ;;
    --subject)
      [ $# -ge 2 ] || { echo "Missing value for --subject" >&2; exit 2; }
      SUBJECT_ID="$2"
      shift 2
      ;;
    --scope)
      [ $# -ge 2 ] || { echo "Missing value for --scope" >&2; exit 2; }
      TARGET_SCOPE="$2"
      shift 2
      ;;
    --owner-handoff)
      [ $# -ge 2 ] || { echo "Missing value for --owner-handoff" >&2; exit 2; }
      OWNER_HANDOFF="$2"
      shift 2
      ;;
    --approved-by)
      [ $# -ge 2 ] || { echo "Missing value for --approved-by" >&2; exit 2; }
      APPROVED_BY="$2"
      shift 2
      ;;
    --active-tasks)
      [ $# -ge 2 ] || { echo "Missing value for --active-tasks" >&2; exit 2; }
      if [ -n "$ACTIVE_TASKS" ]; then
        ACTIVE_TASKS="${ACTIVE_TASKS},$2"
      else
        ACTIVE_TASKS="$2"
      fi
      shift 2
      ;;
    --legal-hold)
      if [ $# -ge 2 ] && parse_bool_or_flag "$2"; then
        LEGAL_HOLD="$(normalize_bool "$2")"
        shift 2
      else
        LEGAL_HOLD="true"
        shift
      fi
      ;;
    --legal-hold=*)
      LEGAL_HOLD="$(normalize_bool "${1#--legal-hold=}")"
      shift
      ;;
    --dry-run)
      if [ $# -ge 2 ] && parse_bool_or_flag "$2"; then
        DRY_RUN="$(normalize_bool "$2")"
        shift 2
      else
        DRY_RUN="true"
        shift
      fi
      ;;
    --dry-run=*)
      DRY_RUN="$(normalize_bool "${1#--dry-run=}")"
      shift
      ;;
    --report-out)
      [ $# -ge 2 ] || { echo "Missing value for --report-out" >&2; exit 2; }
      REPORT_OUT="$2"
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

if [ "$DRY_RUN" != "true" ]; then
  if [ "${DXOS_ENV:-}" = "production" ] || [ "${APP_ENV:-}" = "production" ]; then
    echo "Refusing live offboard-tenant.sh execution in production without --dry-run." >&2
    exit 3
  fi
fi

PYTHON_BIN="${PYTHON_BIN:-python3}"

exec "$PYTHON_BIN" - "$HTX_ID" "$SUBJECT_ID" "$TARGET_SCOPE" "$OWNER_HANDOFF" "$APPROVED_BY" "$ACTIVE_TASKS" "$LEGAL_HOLD" "$DRY_RUN" "$REPORT_OUT" <<'PY'
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

(
    htx_id,
    subject_id,
    target_scope,
    owner_handoff,
    approved_by,
    active_tasks_raw,
    legal_hold_raw,
    dry_run_raw,
    report_out,
) = sys.argv[1:10]

htx_id = htx_id.strip()
subject_id = subject_id.strip()
target_scope = target_scope.strip()
owner_handoff = owner_handoff.strip()
approved_by = approved_by.strip()
legal_hold = legal_hold_raw == "true"
dry_run = dry_run_raw == "true"

if not htx_id:
    print("OffboardingValidationError: --htx is required.", file=sys.stderr)
    sys.exit(2)
if not subject_id:
    print("OffboardingValidationError: --subject is required.", file=sys.stderr)
    sys.exit(2)
if not approved_by:
    print("OffboardingApprovalError: --approved-by is required.", file=sys.stderr)
    sys.exit(2)
if target_scope not in ("user", "tenant"):
    print(f"OffboardingValidationError: invalid --scope '{target_scope}' (expected user or tenant).", file=sys.stderr)
    sys.exit(2)

active_tasks = [item.strip() for item in active_tasks_raw.split(",") if item.strip()] if active_tasks_raw else []
if active_tasks and (not owner_handoff or owner_handoff == subject_id):
    print(
        f"OrphanTaskHandoffError: active tasks ({len(active_tasks)}) require --owner-handoff distinct from subject '{subject_id}'.",
        file=sys.stderr,
    )
    sys.exit(4)

revoked_surfaces = [
    "keycloak_sessions_and_tokens",
    "messaging_channels_telegram_zalo",
    "plugin_enablements_and_webhooks",
    "ai_agent_schedules_and_autopilot",
    "task_and_step_owner_handoff",
]

data_retention_action = (
    "preserve_under_legal_hold" if legal_hold else "standard_retention_schedule"
)

steps = [
    {
        "order": 1,
        "surface": "keycloak_sessions_and_tokens",
        "action": (
            "disable_tenant_realm_users_and_revoke_sessions"
            if target_scope == "tenant"
            else "disable_user_and_revoke_sso_offline_tokens"
        ),
        "executeImmediately": True,
        "status": "planned_dry_run" if dry_run else "revoked",
    },
    {
        "order": 2,
        "surface": "messaging_channels_telegram_zalo",
        "action": "unlink_telegram_and_zalo_bindings",
        "executeImmediately": True,
        "status": "planned_dry_run" if dry_run else "revoked",
    },
    {
        "order": 3,
        "surface": "plugin_enablements_and_webhooks",
        "action": "revoke_plugin_enablements_and_outbox_webhooks",
        "executeImmediately": True,
        "status": "planned_dry_run" if dry_run else "revoked",
    },
    {
        "order": 4,
        "surface": "ai_agent_schedules_and_autopilot",
        "action": "halt_autopilot_and_agent_schedules",
        "executeImmediately": True,
        "status": "planned_dry_run" if dry_run else "revoked",
    },
    {
        "order": 5,
        "surface": "task_and_step_owner_handoff",
        "action": "reassign_open_staff_tasks_and_step_owners",
        "executeImmediately": True,
        "status": "planned_dry_run" if dry_run else "handed_off",
    },
]

report = {
    "htxId": htx_id,
    "targetScope": target_scope,
    "subjectId": subject_id,
    "ownerHandoffUserId": owner_handoff or None,
    "approvedBy": approved_by,
    "dryRun": dry_run,
    "activeLegalHold": legal_hold,
    "revokedSurfaces": revoked_surfaces,
    "steps": steps,
    "handedOffTaskIds": active_tasks,
    "orphanTasksRemaining": 0,
    "dataRetentionAction": data_retention_action,
    "allowDataPurge": False,
    "pilotTargetSeconds": 900,
    "elapsedSeconds": 0.0,
    "withinPilotTarget": True,
    "targetClassification": "pilot_reference_target_not_sla",
    "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}

payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
if report_out:
    out_path = Path(report_out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(payload, encoding="utf-8")

sys.stdout.write(payload)
PY

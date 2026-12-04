#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SHOWCASE_COMPOSE="$ROOT_DIR/docker/docker-compose.showcase.yml"

print_env() {
  cat <<'EOF'
# Judging Panel Showcase Preset (All implemented Wave 3-6 capabilities ON)
DXOS_SHOWCASE_MODE=1
DXOS_HPDI_ASSESSMENT=1
DXOS_METRIC_SHADOW=1
DXOS_WORKFLOW_RUNS=1
DXOS_WORKFLOW_RETRY=1
DXOS_CARE_TICKETS=1
DXOS_TWO_PERSON_MONEY=1
DXOS_DEMO_SELF_APPROVAL=1
DXOS_STAFF_TASK_HANDOVER=1
DXOS_DOC_CLASSIFICATION=1
DXOS_DOC_LIFECYCLE=1
DXOS_DATA_LIFECYCLE=1
DXOS_ACTION_HUB=1
DXOS_DX_JOURNEY=1
DXOS_QUICK_NOTES=1
DXOS_ANOMALY_DRILLDOWN=1
DXOS_REJECTION_AUDIT=1
DXOS_WORKSPACE_DEMO=1
DXOS_WORKSPACE_ENTITY_SEARCH=1
DXOS_EXTERNAL_LLM=0
EOF
}

verify_overlay() {
  if [ ! -f "$SHOWCASE_COMPOSE" ]; then
    echo "Missing showcase compose file: $SHOWCASE_COMPOSE" >&2
    exit 1
  fi
  python3 - "$SHOWCASE_COMPOSE" <<'PY'
import sys, yaml
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    doc = yaml.safe_load(fh)
services = doc.get("services") or {}
assert "web" in services and "dxos-agent" in services, "Missing web/dxos-agent in showcase compose"
web_env = (services["web"] or {}).get("environment") or {}
assert web_env.get("DXOS_DEPLOYMENT") != "production", "Showcase overlay must never force production mode"
assert web_env.get("DXOS_EXTERNAL_LLM") in (None, "0", "false"), "External LLM must stay disabled in showcase"
assert web_env.get("DXOS_SHOWCASE_MODE") == "1", "DXOS_SHOWCASE_MODE must be 1"
print("SHOWCASE_PRESET_OK")
PY
}

case "${1:-print}" in
  print)
    print_env
    ;;
  write)
    TARGET="${2:-$ROOT_DIR/.env.showcase}"
    print_env > "$TARGET"
    echo "Wrote showcase env preset to $TARGET"
    ;;
  verify)
    verify_overlay
    ;;
  *)
    echo "Usage: $0 {print|write [path]|verify}" >&2
    exit 2
    ;;
esac

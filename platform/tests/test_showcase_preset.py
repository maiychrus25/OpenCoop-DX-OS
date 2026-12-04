# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

from pathlib import Path
import subprocess
import yaml

ROOT = Path(__file__).resolve().parents[2]
SHOWCASE_COMPOSE = ROOT / "docker" / "docker-compose.showcase.yml"
SHOWCASE_SCRIPT = ROOT / "scripts" / "showcase-env.sh"

REQUIRED_FLAGS = [
    "DXOS_SHOWCASE_MODE",
    "DXOS_HPDI_ASSESSMENT",
    "DXOS_METRIC_SHADOW",
    "DXOS_WORKFLOW_RUNS",
    "DXOS_WORKFLOW_RETRY",
    "DXOS_CARE_TICKETS",
    "DXOS_TWO_PERSON_MONEY",
    "DXOS_DEMO_SELF_APPROVAL",
    "DXOS_STAFF_TASK_HANDOVER",
    "DXOS_DOC_CLASSIFICATION",
    "DXOS_DOC_LIFECYCLE",
    "DXOS_DATA_LIFECYCLE",
    "DXOS_ACTION_HUB",
    "DXOS_DX_JOURNEY",
    "DXOS_QUICK_NOTES",
    "DXOS_ANOMALY_DRILLDOWN",
    "DXOS_REJECTION_AUDIT",
    "DXOS_WORKSPACE_DEMO",
    "DXOS_WORKSPACE_ENTITY_SEARCH",
]


def test_showcase_compose_enables_all_pitch_flags_without_production_secrets():
    assert SHOWCASE_COMPOSE.is_file()
    doc = yaml.safe_load(SHOWCASE_COMPOSE.read_text(encoding="utf-8"))
    services = doc["services"]
    assert "web" in services
    assert "dxos-agent" in services
    web_env = services["web"]["environment"]
    agent_env = services["dxos-agent"]["environment"]
    for flag in REQUIRED_FLAGS:
        assert web_env.get(flag) == "1", f"Missing or non-1 flag {flag} on web showcase overlay"
    assert web_env.get("DXOS_DEPLOYMENT") != "production"
    assert web_env.get("DXOS_EXTERNAL_LLM") in (None, "0", "false")
    assert agent_env.get("DXOS_WORKFLOW_RETRY") == "1"


def test_showcase_env_script_prints_and_verifies(tmp_path):
    assert SHOWCASE_SCRIPT.is_file()
    out = subprocess.check_output(["bash", str(SHOWCASE_SCRIPT), "print"], cwd=ROOT, text=True)
    for flag in REQUIRED_FLAGS:
        assert f"{flag}=1" in out
    assert "DXOS_DEPLOYMENT=production" not in out

    env_out = tmp_path / ".env.showcase"
    subprocess.check_call(["bash", str(SHOWCASE_SCRIPT), "write", str(env_out)], cwd=ROOT)
    written = env_out.read_text(encoding="utf-8")
    assert "DXOS_SHOWCASE_MODE=1" in written

    verify_out = subprocess.check_output(["bash", str(SHOWCASE_SCRIPT), "verify"], cwd=ROOT, text=True)
    assert "SHOWCASE_PRESET_OK" in verify_out

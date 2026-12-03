# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""End-to-end CLI tests for scripts/offboard-tenant.sh (WP23-03 / QA-PF-65, QA-PF-67)."""

import json
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
OFFBOARD_SCRIPT = ROOT / "scripts" / "offboard-tenant.sh"

EXPECTED_SURFACES = [
    "keycloak_sessions_and_tokens",
    "messaging_channels_telegram_zalo",
    "plugin_enablements_and_webhooks",
    "ai_agent_schedules_and_autopilot",
    "task_and_step_owner_handoff",
]


def _clean_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ.copy()
    env.pop("DXOS_ENV", None)
    env.pop("APP_ENV", None)
    if extra:
        env.update(extra)
    return env


def test_user_offboarding_with_task_handoff_writes_deterministic_report(tmp_path: Path) -> None:
    report_path = tmp_path / "reports" / "user-offboard.json"

    proc = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "uat_officer_01",
            "--scope",
            "user",
            "--owner-handoff",
            "uat_manager_01",
            "--approved-by",
            "security_lead",
            "--active-tasks",
            "task-101,task-102",
            "--report-out",
            str(report_path),
        ],
        cwd=str(ROOT),
        env=_clean_env(),
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, proc.stderr

    stdout_report = json.loads(proc.stdout)
    file_report = json.loads(report_path.read_text(encoding="utf-8"))
    assert stdout_report == file_report

    assert file_report["htxId"] == "sbx_tea_01"
    assert file_report["targetScope"] == "user"
    assert file_report["subjectId"] == "uat_officer_01"
    assert file_report["ownerHandoffUserId"] == "uat_manager_01"
    assert file_report["approvedBy"] == "security_lead"
    assert file_report["revokedSurfaces"] == EXPECTED_SURFACES
    assert file_report["handedOffTaskIds"] == ["task-101", "task-102"]
    assert file_report["orphanTasksRemaining"] == 0
    assert file_report["dataRetentionAction"] == "standard_retention_schedule"
    assert file_report["targetClassification"] == "pilot_reference_target_not_sla"


def test_orphan_task_refusal_when_handoff_missing_or_self(tmp_path: Path) -> None:
    report_path = tmp_path / "should-not-exist.json"

    missing_handoff = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "uat_officer_01",
            "--scope",
            "user",
            "--approved-by",
            "security_lead",
            "--active-tasks",
            "task-101",
            "--report-out",
            str(report_path),
        ],
        cwd=str(ROOT),
        env=_clean_env(),
        capture_output=True,
        text=True,
    )
    assert missing_handoff.returncode != 0
    assert "OrphanTaskHandoffError" in missing_handoff.stderr
    assert not report_path.exists()

    self_handoff = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "uat_officer_01",
            "--scope",
            "user",
            "--owner-handoff",
            "uat_officer_01",
            "--approved-by",
            "security_lead",
            "--active-tasks",
            "task-101",
        ],
        cwd=str(ROOT),
        env=_clean_env(),
        capture_output=True,
        text=True,
    )
    assert self_handoff.returncode != 0
    assert "OrphanTaskHandoffError" in self_handoff.stderr


def test_legal_hold_preserves_data_while_revoking_all_surfaces(tmp_path: Path) -> None:
    report_path = tmp_path / "legal-hold-offboard.json"

    proc = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "sbx_tea_01",
            "--scope",
            "tenant",
            "--owner-handoff",
            "platform_custodian_01",
            "--approved-by",
            "po_lead",
            "--active-tasks",
            "task-901",
            "--legal-hold",
            "--dry-run",
            "--report-out",
            str(report_path),
        ],
        cwd=str(ROOT),
        env=_clean_env(),
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, proc.stderr

    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["targetScope"] == "tenant"
    assert report["dryRun"] is True
    assert report["activeLegalHold"] is True
    assert report["dataRetentionAction"] == "preserve_under_legal_hold"
    assert report["allowDataPurge"] is False
    assert report["revokedSurfaces"] == EXPECTED_SURFACES
    assert report["orphanTasksRemaining"] == 0
    assert report["targetClassification"] == "pilot_reference_target_not_sla"
    assert all(step["executeImmediately"] is True for step in report["steps"])


@pytest.mark.parametrize("env_key", ["DXOS_ENV", "APP_ENV"])
def test_production_env_blocked_unless_dry_run(env_key: str) -> None:
    blocked = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "uat_officer_01",
            "--approved-by",
            "security_lead",
        ],
        cwd=str(ROOT),
        env=_clean_env({env_key: "production"}),
        capture_output=True,
        text=True,
    )
    assert blocked.returncode != 0
    assert "production" in blocked.stderr

    dry_ok = subprocess.run(
        [
            str(OFFBOARD_SCRIPT),
            "--htx",
            "sbx_tea_01",
            "--subject",
            "uat_officer_01",
            "--approved-by",
            "security_lead",
            "--dry-run",
        ],
        cwd=str(ROOT),
        env=_clean_env({env_key: "production"}),
        capture_output=True,
        text=True,
    )
    assert dry_ok.returncode == 0, dry_ok.stderr

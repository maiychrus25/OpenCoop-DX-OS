# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Tests for WP11-02 approval-gated isolated sandbox manager and scripts/sandbox-env.sh."""

import json
import os
import sqlite3
import subprocess
from pathlib import Path

import pytest

from dxos_cli.sandbox import (
    ISOLATION_ENV_OVERRIDES,
    ResetStatement,
    SandboxApprovalError,
    SandboxEnvironmentError,
    SandboxIsolationError,
    assert_tenant_scoped_sql,
    build_tenant_reset_plan,
    init_sandbox,
    main,
    parse_env_file,
    reset_sandbox,
    verify_isolation,
)

ROOT = Path(__file__).resolve().parents[3]
SANDBOX_SCRIPT = ROOT / "scripts" / "sandbox-env.sh"


def _clean_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ.copy()
    for key in (
        "DXOS_ENV",
        "APP_ENV",
        *ISOLATION_ENV_OVERRIDES.keys(),
    ):
        env.pop(key, None)
    if extra:
        env.update(extra)
    return env


@pytest.mark.parametrize("operation", ["init", "reset", "verify-isolation"])
def test_approval_is_mandatory_for_all_operations(tmp_path: Path, operation: str, capsys) -> None:
    rc_missing_approver = main(
        [operation, "--htx", "sbx_tea_01", "--ticket", "JIRA-101", "--output-dir", str(tmp_path)]
    )
    assert rc_missing_approver != 0
    assert "approved-by" in capsys.readouterr().err

    rc_missing_ticket = main(
        [operation, "--htx", "sbx_tea_01", "--approved-by", "po_lead", "--output-dir", str(tmp_path)]
    )
    assert rc_missing_ticket != 0
    assert "ticket" in capsys.readouterr().err

    with pytest.raises(SandboxApprovalError):
        init_sandbox(htx_code="sbx_tea_01", approved_by="", ticket="JIRA-101")
    with pytest.raises(SandboxApprovalError):
        reset_sandbox(htx_code="sbx_tea_01", approved_by="po_lead", ticket="  ")
    with pytest.raises(SandboxApprovalError):
        verify_isolation(htx_code="sbx_tea_01", approved_by="", ticket="")


@pytest.mark.parametrize("env_key", ["DXOS_ENV", "APP_ENV"])
@pytest.mark.parametrize("operation", ["init", "reset", "verify-isolation"])
def test_production_environment_guard_refuses_execution(
    monkeypatch, tmp_path: Path, env_key: str, operation: str
) -> None:
    monkeypatch.delenv("DXOS_ENV", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.setenv(env_key, "production")

    with pytest.raises(SandboxEnvironmentError, match="production"):
        if operation == "init":
            init_sandbox(
                htx_code="sbx_tea_01",
                approved_by="po_lead",
                ticket="CHG-1",
                output_dir=tmp_path,
            )
        elif operation == "reset":
            reset_sandbox(
                htx_code="sbx_tea_01",
                approved_by="po_lead",
                ticket="CHG-1",
                output_dir=tmp_path,
            )
        else:
            verify_isolation(
                htx_code="sbx_tea_01",
                approved_by="po_lead",
                ticket="CHG-1",
                output_dir=tmp_path,
            )

    assert main(
        [operation, "--htx", "sbx_tea_01", "--approved-by", "po_lead", "--ticket", "CHG-1"]
    ) != 0


def test_sandbox_htx_prefix_required_unless_explicitly_overridden(tmp_path: Path) -> None:
    with pytest.raises(SandboxIsolationError, match="sbx_"):
        init_sandbox(
            htx_code="TC",
            approved_by="po_lead",
            ticket="CHG-2",
            output_dir=tmp_path,
            env={},
        )

    res = init_sandbox(
        htx_code="custom_uat_01",
        approved_by="po_lead",
        ticket="CHG-2",
        output_dir=tmp_path,
        allow_custom_sandbox_code=True,
        env={},
    )
    assert res["htxCode"] == "custom_uat_01"
    assert (tmp_path / "sandbox-manifest.json").is_file()


@pytest.mark.parametrize(
    "bad_flag,bad_value",
    [
        ("DXOS_EXTERNAL_LLM", "1"),
        ("TELEGRAM_OUTBOUND_ENABLED", "1"),
        ("ZALO_OUTBOUND_ENABLED", "1"),
        ("SMTP_OUTBOUND_ENABLED", "1"),
        ("PAYMENT_GATEWAY_LIVE", "1"),
        ("DATA_PROVENANCE", "real"),
    ],
)
def test_all_six_isolation_flags_locked_and_verify_isolation_fails_when_enabled(
    tmp_path: Path, bad_flag: str, bad_value: str
) -> None:
    init_sandbox(
        htx_code="sbx_tea_01",
        approved_by="qa_lead",
        ticket="UAT-200",
        output_dir=tmp_path,
        env={},
    )

    env_overrides = parse_env_file(tmp_path / ".env.sandbox")
    for flag, expected in ISOLATION_ENV_OVERRIDES.items():
        assert env_overrides[flag] == expected

    verified = verify_isolation(
        htx_code="sbx_tea_01",
        approved_by="qa_lead",
        ticket="UAT-200",
        output_dir=tmp_path,
        env={},
    )
    assert verified["isolated"] is True
    assert verified["verifiedFlags"] == ISOLATION_ENV_OVERRIDES

    with pytest.raises(SandboxIsolationError, match=bad_flag):
        verify_isolation(
            htx_code="sbx_tea_01",
            approved_by="qa_lead",
            ticket="UAT-200",
            output_dir=tmp_path,
            env={bad_flag: bad_value},
        )


def test_tenant_scoped_sql_plan_validator_and_isolation_across_tenants(tmp_path: Path) -> None:
    plan_a = build_tenant_reset_plan("sbx_a", htx_profile_id="profile-sbx-a")
    assert len(plan_a) >= 10
    assert_tenant_scoped_sql(
        plan_a,
        expected_htx_code="sbx_a",
        expected_htx_profile_id="profile-sbx-a",
    )

    # Reject unscoped or dangerous SQL statements.
    for dangerous_sql in (
        "DELETE FROM platform.staff_tasks",
        "DELETE FROM platform.staff_tasks WHERE 1=1",
        "DELETE FROM platform.staff_tasks WHERE htx_code = %s OR 1=1",
        "UPDATE platform.autopilot SET enabled = false",
        "TRUNCATE TABLE platform.staff_tasks",
    ):
        with pytest.raises(SandboxIsolationError):
            assert_tenant_scoped_sql([dangerous_sql])

    # Reject mismatched tenant parameter.
    with pytest.raises(SandboxIsolationError):
        assert_tenant_scoped_sql(
            [
                ResetStatement(
                    table="platform.staff_tasks",
                    scope_column="htx_code",
                    sql="DELETE FROM platform.staff_tasks WHERE htx_code = %s",
                    params=("sbx_b",),
                )
            ],
            expected_htx_code="sbx_a",
        )

    # Execute generated SQL plan in SQLite simulation proving sbx_b remains untouched.
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE staff_tasks (id TEXT, htx_code TEXT)")
    conn.execute("INSERT INTO staff_tasks VALUES ('t1', 'sbx_a'), ('t2', 'sbx_b')")
    for stmt in plan_a:
        if stmt.table == "platform.staff_tasks":
            conn.execute(stmt.sql.replace("platform.", "").replace("%s", "?"), stmt.params)
    remaining = conn.execute("SELECT id, htx_code FROM staff_tasks").fetchall()
    assert remaining == [("t2", "sbx_b")]


def test_reset_is_idempotent_across_two_consecutive_runs(tmp_path: Path) -> None:
    dir_a = tmp_path / "sbx_a"
    dir_b = tmp_path / "sbx_b"

    init_sandbox(
        htx_code="sbx_b",
        approved_by="qa_lead",
        ticket="UAT-202",
        output_dir=dir_b,
        env={},
    )
    manifest_b_before = (dir_b / "sandbox-manifest.json").read_text(encoding="utf-8")

    first = reset_sandbox(
        htx_code="sbx_a",
        approved_by="qa_lead",
        ticket="UAT-201",
        output_dir=dir_a,
        env={},
    )
    second = reset_sandbox(
        htx_code="sbx_a",
        approved_by="qa_lead",
        ticket="UAT-201",
        output_dir=dir_a,
        env={},
    )

    assert first["statementCount"] == second["statementCount"]
    assert first["statements"] == second["statements"]
    assert first["paraSeedCount"] == second["paraSeedCount"] == 4

    manifest = json.loads((dir_a / "sandbox-manifest.json").read_text(encoding="utf-8"))
    assert manifest["htxCode"] == "sbx_a"
    assert manifest["dataStatus"] == "synthetic"
    assert manifest["approvedBy"] == "qa_lead"
    assert manifest["approvalTicket"] == "UAT-201"
    assert manifest["isolatedChannels"] == ISOLATION_ENV_OVERRIDES
    assert manifest["resetAt"].endswith("Z")
    assert len(manifest["keyUserAccounts"]) == 4
    assert all(acc["accountKind"] == "synthetic_uat" for acc in manifest["keyUserAccounts"])

    # Second tenant directory remains untouched.
    assert (dir_b / "sandbox-manifest.json").read_text(encoding="utf-8") == manifest_b_before


def test_sandbox_env_script_end_to_end(tmp_path: Path) -> None:
    out_dir = tmp_path / "sandbox_run"
    env = _clean_env()

    init_proc = subprocess.run(
        [
            str(SANDBOX_SCRIPT),
            "init",
            "--htx",
            "stg_tea_01",
            "--approved-by",
            "po_lead",
            "--ticket",
            "STG-42",
            "--output-dir",
            str(out_dir),
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert init_proc.returncode == 0, init_proc.stderr
    assert (out_dir / "sandbox-manifest.json").is_file()
    assert (out_dir / ".env.sandbox").is_file()
    assert (out_dir / "para" / "manifest.json").is_file()

    verify_ok = subprocess.run(
        [
            str(SANDBOX_SCRIPT),
            "verify-isolation",
            "--htx",
            "stg_tea_01",
            "--approved-by",
            "po_lead",
            "--ticket",
            "STG-42",
            "--output-dir",
            str(out_dir),
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert verify_ok.returncode == 0, verify_ok.stderr

    verify_fail = subprocess.run(
        [
            str(SANDBOX_SCRIPT),
            "verify-isolation",
            "--htx",
            "stg_tea_01",
            "--approved-by",
            "po_lead",
            "--ticket",
            "STG-42",
            "--output-dir",
            str(out_dir),
        ],
        cwd=str(ROOT),
        env=_clean_env({"TELEGRAM_OUTBOUND_ENABLED": "1"}),
        capture_output=True,
        text=True,
    )
    assert verify_fail.returncode != 0
    assert "TELEGRAM_OUTBOUND_ENABLED" in verify_fail.stderr

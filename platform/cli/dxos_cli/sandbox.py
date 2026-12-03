# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Approval-gated isolated sandbox manager (WP11-02 / PF-27, PF-55).

Enforces:
- Mandatory operator approval (`--approved-by` and `--ticket`).
- Hard refusal when `DXOS_ENV=production` or `APP_ENV=production`.
- Sandbox HTX prefix (`sbx_`, `stg_`, `demo_`) unless `--allow-custom-sandbox-code`.
- Outbound side-effect lock (`DXOS_EXTERNAL_LLM=0`, `TELEGRAM_OUTBOUND_ENABLED=0`,
  `ZALO_OUTBOUND_ENABLED=0`, `SMTP_OUTBOUND_ENABLED=0`, `PAYMENT_GATEWAY_LIVE=0`,
  `DATA_PROVENANCE=synthetic`).
- Strictly tenant-scoped SQL reset plans (`WHERE htx_code = %s` / `WHERE htx_profile_id = %s`)
  verified by `assert_tenant_scoped_sql` before any execution, plus synthetic PARA seed
  and zero-PII `sandbox-manifest.json` generation.
"""
from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
from typing import Any, Mapping, Sequence

from dxos_cli.para_seed import assert_zero_pii, run_para_seed

ALLOWED_SANDBOX_PREFIXES: tuple[str, ...] = ("sbx_", "stg_", "demo_")
SANDBOX_HTX_CODE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$")
PARA_HTX_SANITIZE_RE = re.compile(r"[^A-Z0-9_-]")

ISOLATION_ENV_OVERRIDES: dict[str, str] = {
    "DXOS_EXTERNAL_LLM": "0",
    "TELEGRAM_OUTBOUND_ENABLED": "0",
    "ZALO_OUTBOUND_ENABLED": "0",
    "SMTP_OUTBOUND_ENABLED": "0",
    "PAYMENT_GATEWAY_LIVE": "0",
    "DATA_PROVENANCE": "synthetic",
}

# Child-first tenant-scoped reset targets across platform, app_tea, and core schemas.
SANDBOX_RESET_TABLES: tuple[tuple[str, str], ...] = (
    ("platform.chat_messages", "htx_code"),
    ("platform.chat_sessions", "htx_code"),
    ("platform.staff_tasks", "htx_code"),
    ("platform.agent_proposals", "htx_code"),
    ("platform.agent_runs", "htx_code"),
    ("platform.autopilot", "htx_code"),
    ("platform.telegram_outbox", "htx_code"),
    ("platform.telegram_links", "htx_code"),
    ("platform.zalo_outbox", "htx_code"),
    ("platform.zalo_links", "htx_code"),
    ("platform.app_enablements", "htx_code"),
    ("app_tea.fresh_leaf_tickets", "htx_profile_id"),
    ("app_tea.daily_leaf_prices", "htx_profile_id"),
    ("core.notifications", "htx_profile_id"),
    ("core.lots", "htx_profile_id"),
    ("core.households", "htx_profile_id"),
)

_SCOPED_DML_RE = re.compile(
    r"^\s*(?:DELETE\s+FROM|UPDATE)\s+[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?"
    r"(?:\s+SET\s+.+?)?"
    r"\s+WHERE\s+(?:[a-z_][a-z0-9_]*\.)?(htx_code|htx_profile_id)\s*=\s*%s"
    r"(?:\s+AND\s+.+?)?\s*;?\s*$",
    re.IGNORECASE | re.DOTALL,
)
_FORBIDDEN_SQL_RE = re.compile(r"\b(?:TRUNCATE|DROP|ALTER)\b", re.IGNORECASE)
_TOP_LEVEL_OR_RE = re.compile(r"\bOR\b", re.IGNORECASE)


class SandboxError(Exception):
    """Base error for sandbox provisioning, reset, and isolation failures."""


class SandboxApprovalError(SandboxError):
    """Raised when `--approved-by` or `--ticket` is missing or blank."""


class SandboxEnvironmentError(SandboxError):
    """Raised when execution is attempted in a production environment."""


class SandboxIsolationError(SandboxError):
    """Raised when tenant scoping, HTX prefix, or outbound locks are violated."""


@dataclass(frozen=True)
class ResetStatement:
    table: str
    scope_column: str
    sql: str
    params: tuple[Any, ...]


def assert_approval(approved_by: str | None, ticket: str | None) -> tuple[str, str]:
    """Require non-empty approver ID and approval ticket reference."""
    approver = (approved_by or "").strip()
    ref = (ticket or "").strip()
    if not approver or not ref:
        raise SandboxApprovalError(
            "Thiếu phê duyệt sandbox: bắt buộc phải truyền cả --approved-by và --ticket."
        )
    return approver, ref


def assert_not_production(env: Mapping[str, str] | None = None) -> None:
    """Refuse execution whenever DXOS_ENV=production or APP_ENV=production."""
    source = os.environ if env is None else env
    for key in ("DXOS_ENV", "APP_ENV"):
        if source.get(key, "").strip().lower() == "production":
            raise SandboxEnvironmentError(
                f"Từ chối chạy sandbox manager trong môi trường production ({key}=production)."
            )


def validate_sandbox_htx_code(
    htx_code: str,
    *,
    allow_custom_sandbox_code: bool = False,
) -> str:
    """Validate HTX code syntax and enforce sandbox prefix unless explicitly overridden."""
    code = (htx_code or "").strip()
    if not SANDBOX_HTX_CODE_RE.fullmatch(code):
        raise SandboxIsolationError(
            f"Mã HTX sandbox '{htx_code}' không hợp lệ (chỉ gồm A-Z, a-z, 0-9, _ và -, dài 2-32 ký tự)."
        )
    if not allow_custom_sandbox_code and not code.startswith(ALLOWED_SANDBOX_PREFIXES):
        raise SandboxIsolationError(
            f"Mã HTX '{code}' phải bắt đầu bằng {', '.join(ALLOWED_SANDBOX_PREFIXES)} "
            "(hoặc truyền --allow-custom-sandbox-code nếu đã được phê duyệt ngoại lệ)."
        )
    return code


def to_para_htx_code(htx_code: str) -> str:
    """Normalize a sandbox HTX code into para_seed's uppercase `^[A-Z0-9_-]{1,20}$` format."""
    cleaned = PARA_HTX_SANITIZE_RE.sub("_", htx_code.strip().upper())[:20]
    return cleaned or "SBX"


def assert_tenant_scoped_sql(
    statements: Sequence[ResetStatement | str | Mapping[str, Any]],
    *,
    expected_htx_code: str | None = None,
    expected_htx_profile_id: str | None = None,
) -> None:
    """Prove every DELETE/UPDATE statement is strictly parameterized by htx_code or htx_profile_id."""
    if not statements:
        raise SandboxIsolationError("Kế hoạch reset SQL rỗng: không có câu lệnh được kiểm chứng.")

    for idx, item in enumerate(statements):
        if isinstance(item, ResetStatement):
            raw_sql = item.sql
            params = item.params
        elif isinstance(item, Mapping):
            raw_sql = str(item.get("sql", ""))
            params = tuple(item.get("params", ()))
        else:
            raw_sql = str(item)
            params = ()

        if _FORBIDDEN_SQL_RE.search(raw_sql):
            raise SandboxIsolationError(
                f"Câu lệnh SQL #{idx} chứa thao tác bị cấm (TRUNCATE/DROP/ALTER): {raw_sql}"
            )

        match = _SCOPED_DML_RE.match(raw_sql)
        if not match:
            raise SandboxIsolationError(
                f"Câu lệnh SQL #{idx} thiếu điều kiện WHERE htx_code = %s hoặc "
                f"WHERE htx_profile_id = %s: {raw_sql}"
            )

        where_pos = raw_sql.upper().find("WHERE")
        where_tail = raw_sql[where_pos:]
        if _TOP_LEVEL_OR_RE.search(where_tail):
            raise SandboxIsolationError(
                f"Câu lệnh SQL #{idx} không được chứa OR trong mệnh đề WHERE cô lập tenant: {raw_sql}"
            )

        scope_col = match.group(1).lower()
        if isinstance(item, (ResetStatement, Mapping)):
            if not params:
                raise SandboxIsolationError(
                    f"Câu lệnh SQL #{idx} thiếu tham số ràng buộc tenant ({scope_col})."
                )
            if scope_col == "htx_code" and expected_htx_code is not None and params[0] != expected_htx_code:
                raise SandboxIsolationError(
                    f"Câu lệnh SQL #{idx} trỏ sai htx_code: {params[0]!r} != {expected_htx_code!r}"
                )
            if (
                scope_col == "htx_profile_id"
                and expected_htx_profile_id is not None
                and params[0] != expected_htx_profile_id
            ):
                raise SandboxIsolationError(
                    f"Câu lệnh SQL #{idx} trỏ sai htx_profile_id: {params[0]!r} != {expected_htx_profile_id!r}"
                )


def build_tenant_reset_plan(
    htx_code: str,
    *,
    htx_profile_id: str | None = None,
) -> list[ResetStatement]:
    """Build parameterized child-first DELETE plan scoped strictly to one sandbox tenant."""
    profile_id = (htx_profile_id or f"htx-profile-{htx_code}").strip()
    statements: list[ResetStatement] = []
    for table, scope_column in SANDBOX_RESET_TABLES:
        param_value = htx_code if scope_column == "htx_code" else profile_id
        statements.append(
            ResetStatement(
                table=table,
                scope_column=scope_column,
                sql=f"DELETE FROM {table} WHERE {scope_column} = %s",
                params=(param_value,),
            )
        )
    assert_tenant_scoped_sql(
        statements,
        expected_htx_code=htx_code,
        expected_htx_profile_id=profile_id,
    )
    return statements


def build_synthetic_key_users(htx_code: str) -> list[dict[str, str]]:
    """Generate deterministic synthetic UAT key-user descriptors with zero PII or secrets."""
    slug = re.sub(r"[^a-z0-9_]", "_", htx_code.lower())
    return [
        {
            "username": f"uat_manager_{slug}",
            "role": "manager",
            "htxCode": htx_code,
            "accountKind": "synthetic_uat",
        },
        {
            "username": f"uat_officer_{slug}",
            "role": "officer",
            "htxCode": htx_code,
            "accountKind": "synthetic_uat",
        },
        {
            "username": f"uat_accountant_{slug}",
            "role": "accountant",
            "htxCode": htx_code,
            "accountKind": "synthetic_uat",
        },
        {
            "username": f"uat_farmer_{slug}",
            "role": "farmer",
            "htxCode": htx_code,
            "accountKind": "synthetic_uat",
        },
    ]


def parse_env_file(path: Path) -> dict[str, str]:
    """Parse KEY=VALUE lines from a generated `.env.sandbox` file."""
    parsed: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        parsed[key.strip()] = value.strip()
    return parsed


def write_env_overrides(output_dir: Path, htx_code: str) -> Path:
    """Write deterministic outbound isolation overrides to `<output_dir>/.env.sandbox`."""
    output_dir.mkdir(parents=True, exist_ok=True)
    env_path = output_dir / ".env.sandbox"
    lines = [
        # REUSE-IgnoreStart
        "# SPDX-License-Identifier: MIT",
        # REUSE-IgnoreEnd
        f"# Isolated sandbox environment overrides for {htx_code} (synthetic-only)",
        f"DXOS_SANDBOX_HTX={htx_code}",
        *(f"{key}={value}" for key, value in ISOLATION_ENV_OVERRIDES.items()),
    ]
    env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return env_path


def _write_manifest(
    output_dir: Path,
    *,
    htx_code: str,
    approved_by: str,
    ticket: str,
    para_bundle: dict[str, Any],
    reset_plan: Sequence[ResetStatement],
    para_dir: Path | None,
) -> Path:
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest: dict[str, Any] = {
        "htxCode": htx_code,
        "dataStatus": "synthetic",
        "approvedBy": approved_by,
        "approvalTicket": ticket,
        "isolatedChannels": dict(ISOLATION_ENV_OVERRIDES),
        "resetAt": now_iso,
        "keyUserAccounts": build_synthetic_key_users(htx_code),
        "paraSeed": {
            "htxCode": para_bundle["htx_code"],
            "dataStatus": para_bundle["data_status"],
            "publicationStatus": para_bundle["publication_status"],
            "classification": para_bundle["classification"],
            "documentCount": len(para_bundle["documents"]),
            "outputDir": str(para_dir) if para_dir is not None else None,
        },
        "resetSqlPlan": [
            {
                "table": stmt.table,
                "scopeColumn": stmt.scope_column,
                "sql": stmt.sql,
                "paramCount": len(stmt.params),
            }
            for stmt in reset_plan
        ],
    }
    serialized = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    assert_zero_pii(serialized, label="sandbox-manifest.json")
    manifest_path = output_dir / "sandbox-manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(serialized, encoding="utf-8")
    return manifest_path


def init_sandbox(
    *,
    htx_code: str,
    approved_by: str,
    ticket: str,
    output_dir: Path | None = None,
    dry_run: bool = False,
    allow_custom_sandbox_code: bool = False,
    env: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Initialize an isolated synthetic sandbox environment after verifying gates."""
    approver, approval_ticket = assert_approval(approved_by, ticket)
    assert_not_production(env)
    code = validate_sandbox_htx_code(
        htx_code, allow_custom_sandbox_code=allow_custom_sandbox_code
    )
    para_code = to_para_htx_code(code)
    para_dir = (output_dir / "para") if (output_dir is not None and not dry_run) else None
    para_bundle = run_para_seed(
        para_code,
        output_dir=para_dir,
        dry_run=dry_run,
        env=env,
        emit_json=True,
    )
    reset_plan = build_tenant_reset_plan(code)

    env_file: Path | None = None
    manifest_path: Path | None = None
    if output_dir is not None and not dry_run:
        env_file = write_env_overrides(output_dir, code)
        manifest_path = _write_manifest(
            output_dir,
            htx_code=code,
            approved_by=approver,
            ticket=approval_ticket,
            para_bundle=para_bundle,
            reset_plan=reset_plan,
            para_dir=para_dir,
        )

    return {
        "operation": "init",
        "htxCode": code,
        "dataStatus": "synthetic",
        "approvedBy": approver,
        "approvalTicket": approval_ticket,
        "isolatedChannels": dict(ISOLATION_ENV_OVERRIDES),
        "envFile": str(env_file) if env_file is not None else None,
        "manifestPath": str(manifest_path) if manifest_path is not None else None,
        "paraSeedCount": len(para_bundle["documents"]),
        "dryRun": dry_run,
    }


def reset_sandbox(
    *,
    htx_code: str,
    approved_by: str,
    ticket: str,
    output_dir: Path | None = None,
    htx_profile_id: str | None = None,
    dry_run: bool = False,
    allow_custom_sandbox_code: bool = False,
    env: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Idempotently build & validate tenant-scoped reset SQL, re-seed PARA, and write manifest."""
    approver, approval_ticket = assert_approval(approved_by, ticket)
    assert_not_production(env)
    code = validate_sandbox_htx_code(
        htx_code, allow_custom_sandbox_code=allow_custom_sandbox_code
    )
    reset_plan = build_tenant_reset_plan(code, htx_profile_id=htx_profile_id)
    assert_tenant_scoped_sql(
        reset_plan,
        expected_htx_code=code,
        expected_htx_profile_id=(htx_profile_id or f"htx-profile-{code}").strip(),
    )

    para_code = to_para_htx_code(code)
    para_dir = (output_dir / "para") if (output_dir is not None and not dry_run) else None
    para_bundle = run_para_seed(
        para_code,
        output_dir=para_dir,
        dry_run=dry_run,
        env=env,
        emit_json=True,
    )

    env_file: Path | None = None
    manifest_path: Path | None = None
    if output_dir is not None and not dry_run:
        env_file = write_env_overrides(output_dir, code)
        manifest_path = _write_manifest(
            output_dir,
            htx_code=code,
            approved_by=approver,
            ticket=approval_ticket,
            para_bundle=para_bundle,
            reset_plan=reset_plan,
            para_dir=para_dir,
        )

    return {
        "operation": "reset",
        "htxCode": code,
        "dataStatus": "synthetic",
        "approvedBy": approver,
        "approvalTicket": approval_ticket,
        "isolatedChannels": dict(ISOLATION_ENV_OVERRIDES),
        "statementCount": len(reset_plan),
        "statements": [asdict(stmt) for stmt in reset_plan],
        "envFile": str(env_file) if env_file is not None else None,
        "manifestPath": str(manifest_path) if manifest_path is not None else None,
        "paraSeedCount": len(para_bundle["documents"]),
        "dryRun": dry_run,
    }


def verify_isolation(
    *,
    htx_code: str,
    approved_by: str,
    ticket: str,
    output_dir: Path | None = None,
    allow_custom_sandbox_code: bool = False,
    env: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Fail closed unless approval, non-production, HTX prefix, and all 6 isolation flags hold."""
    approver, approval_ticket = assert_approval(approved_by, ticket)
    assert_not_production(env)
    code = validate_sandbox_htx_code(
        htx_code, allow_custom_sandbox_code=allow_custom_sandbox_code
    )

    effective: dict[str, str] = {}
    if output_dir is not None:
        env_file = output_dir / ".env.sandbox"
        if env_file.is_file():
            effective.update(parse_env_file(env_file))

    live_env = os.environ if env is None else env
    for key in ISOLATION_ENV_OVERRIDES:
        if key in live_env:
            effective[key] = live_env[key].strip()

    violations: list[str] = []
    for key, expected in ISOLATION_ENV_OVERRIDES.items():
        actual = effective.get(key)
        if actual != expected:
            violations.append(f"{key}={actual!r} (expected {expected!r})")

    if violations:
        raise SandboxIsolationError(
            "Kiểm tra cô lập sandbox thất bại: " + "; ".join(violations)
        )

    if output_dir is not None:
        manifest_path = output_dir / "sandbox-manifest.json"
        if manifest_path.is_file():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            if manifest.get("htxCode") != code:
                raise SandboxIsolationError(
                    f"Manifest htxCode mismatch: {manifest.get('htxCode')!r} != {code!r}"
                )
            if manifest.get("dataStatus") != "synthetic":
                raise SandboxIsolationError(
                    f"Manifest dataStatus phải là 'synthetic', nhận {manifest.get('dataStatus')!r}"
                )

    return {
        "operation": "verify-isolation",
        "htxCode": code,
        "dataStatus": "synthetic",
        "approvedBy": approver,
        "approvalTicket": approval_ticket,
        "isolated": True,
        "verifiedFlags": dict(ISOLATION_ENV_OVERRIDES),
    }


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dxos_cli.sandbox",
        description="Approval-gated isolated sandbox manager (WP11-02).",
    )
    parser.add_argument(
        "operation",
        choices=("init", "reset", "verify-isolation"),
        help="Sandbox lifecycle operation.",
    )
    parser.add_argument("--htx", required=True, help="Sandbox HTX code (sbx_*, stg_*, demo_*).")
    parser.add_argument("--approved-by", default="", help="Approver identifier (required).")
    parser.add_argument("--ticket", default="", help="Approval ticket reference (required).")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Directory for .env.sandbox, synthetic PARA seed, and sandbox-manifest.json.",
    )
    parser.add_argument(
        "--htx-profile-id",
        default=None,
        help="Optional htx_profile_id UUID/identifier for core/app_tea tables.",
    )
    parser.add_argument(
        "--allow-custom-sandbox-code",
        action="store_true",
        help="Explicitly allow an HTX code outside sbx_/stg_/demo_ prefixes.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and emit plan JSON without writing files.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    try:
        if args.operation == "init":
            result = init_sandbox(
                htx_code=args.htx,
                approved_by=args.approved_by,
                ticket=args.ticket,
                output_dir=args.output_dir,
                dry_run=args.dry_run,
                allow_custom_sandbox_code=args.allow_custom_sandbox_code,
            )
        elif args.operation == "reset":
            result = reset_sandbox(
                htx_code=args.htx,
                approved_by=args.approved_by,
                ticket=args.ticket,
                output_dir=args.output_dir,
                htx_profile_id=args.htx_profile_id,
                dry_run=args.dry_run,
                allow_custom_sandbox_code=args.allow_custom_sandbox_code,
            )
        else:
            result = verify_isolation(
                htx_code=args.htx,
                approved_by=args.approved_by,
                ticket=args.ticket,
                output_dir=args.output_dir,
                allow_custom_sandbox_code=args.allow_custom_sandbox_code,
            )
    except SandboxError as exc:
        print(f"sandbox {args.operation}: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

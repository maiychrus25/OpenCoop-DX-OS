#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Non-destructive 5S dry-run & periodic audit report generator (WP25-02: PF-73, PF-74).

Strictly read-only: NEVER deletes files, mutates git state, or executes DB writes.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

READ_ONLY: bool = True
DELETED_ITEMS_COUNT: int = 0
VALID_DATA_STATUSES = {"real", "synthetic", "insufficient_evidence"}

EXCLUDED_DIRS = {
    ".git",
    "node_modules",
    ".next",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".turbo",
    ".pytest_cache",
}

STALE_SUFFIX_RE = re.compile(
    r"(?:\.(?:bak|old|orig|tmp|temp|swp)|(?:^|[-_])(?:copy|v2|v3|final)\.[^./]+|~)$",
    re.IGNORECASE,
)
MIGRATION_TS_RE = re.compile(r"^(\d{14})_(.+)$")
PARA_REQUIRED_DIRS = ("1-projects", "2-areas", "3-resources", "4-archives")
SPDX_SCAN_PREFIXES = (
    "docs/masterplan/wave4",
    "docs/masterplan/wave6",
    "docs/masterplan/external-kits",
    "apps/web/src/lib/flags",
    "apps/web/src/domain/governance",
    "apps/web/src/domain/hpdi",
    "apps/web/src/domain/shared",
)
KNOWN_FEATURE_FLAGS = (
    "DXOS_DATA_LIFECYCLE",
    "DXOS_MONEY_STEP_UP",
    "DXOS_TWO_PERSON_MONEY",
    "DXOS_EMERGENCY_SELF_APPROVAL",
    "DXOS_DOC_CLASSIFICATION",
    "DXOS_EXTERNAL_LLM",
    "DXOS_WORKSPACE_DEMO",
    "DXOS_LABS",
)


def _utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def _iso_utc(value: dt.datetime) -> str:
    return value.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _detect_git_sha(repo_root: Path) -> str:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if proc.returncode == 0:
            sha = proc.stdout.strip()
            if sha:
                return sha
    except OSError:
        pass
    return "unknown"


def _iter_repo_files(repo_root: Path) -> list[Path]:
    collected: list[Path] = []
    for root, dirs, files in os.walk(repo_root, topdown=True, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDED_DIRS)
        root_path = Path(root)
        for name in sorted(files):
            collected.append(root_path / name)
    return collected


def _check_sort(repo_root: Path, snapshot: dict[str, Any] | None) -> dict[str, Any]:
    stale_files: list[str] = []
    for path in _iter_repo_files(repo_root):
        rel = path.relative_to(repo_root).as_posix()
        if STALE_SUFFIX_RE.search(path.name):
            stale_files.append(rel)

    snapshot_sort = (snapshot or {}).get("sort", {})
    dup_households = snapshot_sort.get("duplicateHouseholds")
    dup_partners = snapshot_sort.get("duplicatePartners")
    orphan_rows = snapshot_sort.get("orphanRows")

    return {
        "pillar": "sort",
        "title": "Sàng lọc (Sort)",
        "status": "attention" if stale_files or any(
            isinstance(x, int) and x > 0 for x in (dup_households, dup_partners, orphan_rows)
        ) else "pass",
        "staleBackupOrTempFiles": stale_files,
        "staleBackupOrTempCount": len(stale_files),
        "dbSnapshot": {
            "duplicateHouseholds": dup_households,
            "duplicatePartners": dup_partners,
            "orphanRows": orphan_rows,
            "dataStatus": snapshot.get("dataStatus", "synthetic") if snapshot and snapshot_sort else "insufficient_evidence",
        },
    }


def _check_set_in_order(repo_root: Path, snapshot: dict[str, Any] | None) -> dict[str, Any]:
    migrations_dir = repo_root / "apps" / "web" / "prisma" / "migrations"
    migration_timestamps: list[tuple[str, str]] = []
    out_of_order: list[dict[str, str]] = []
    duplicate_timestamps: list[dict[str, Any]] = []

    if migrations_dir.is_dir():
        entries = sorted(p.name for p in migrations_dir.iterdir() if p.is_dir())
        seen_ts: dict[str, list[str]] = {}
        prev_ts = ""
        for name in entries:
            m = MIGRATION_TS_RE.match(name)
            if not m:
                continue
            ts = m.group(1)
            migration_timestamps.append((ts, name))
            seen_ts.setdefault(ts, []).append(name)
            if prev_ts and ts < prev_ts:
                out_of_order.append({"previous": prev_ts, "current": ts, "migration": name})
            prev_ts = ts
        for ts, names in sorted(seen_ts.items()):
            if len(names) > 1:
                duplicate_timestamps.append({"timestamp": ts, "migrations": names})

    para_dir = repo_root / "docs" / "templates" / "para-tea-cooperative"
    missing_para_dirs: list[str] = []
    if para_dir.is_dir():
        for req in PARA_REQUIRED_DIRS:
            if not (para_dir / req).is_dir():
                missing_para_dirs.append(req)
    else:
        missing_para_dirs = list(PARA_REQUIRED_DIRS)

    snapshot_order = (snapshot or {}).get("setInOrder", {})
    return {
        "pillar": "set_in_order",
        "title": "Sắp xếp (Set in Order)",
        "status": "attention" if (out_of_order or (para_dir.is_dir() and missing_para_dirs)) else "pass",
        "migrationsChecked": len(migration_timestamps),
        "migrationsOutOfOrder": out_of_order,
        "migrationsDuplicateTimestamps": duplicate_timestamps,
        "paraTemplatePresent": para_dir.is_dir(),
        "paraMissingRootDirs": missing_para_dirs if para_dir.is_dir() else [],
        "objectStoreSnapshot": {
            "staleProjectsIn1Projects": snapshot_order.get("staleProjectsIn1Projects"),
            "outOfNamespaceKeys": snapshot_order.get("outOfNamespaceKeys"),
            "dataStatus": snapshot.get("dataStatus", "synthetic") if snapshot and snapshot_order else "insufficient_evidence",
        },
    }


def _check_shine(snapshot: dict[str, Any] | None) -> dict[str, Any]:
    docs_snap = (snapshot or {}).get("shine", {})
    unclassified = docs_snap.get("unclassifiedDocsCount")
    total_docs = docs_snap.get("totalDocsCount")
    unclassified_ratio: float | None = None
    if isinstance(unclassified, (int, float)) and isinstance(total_docs, (int, float)) and total_docs > 0:
        unclassified_ratio = round(float(unclassified) / float(total_docs), 4)

    draft_age_days = docs_snap.get("draftBacklogMaxAgeDays")
    draft_overdue = docs_snap.get("draftOverdueCount")
    audit_first_bad_id = docs_snap.get("auditVerifyFirstBadId")
    infected_files = docs_snap.get("infectedOrUnscannableFilesCount")
    outbox_perm_failures = docs_snap.get("outboxPermanentFailuresCount")

    has_snapshot_metrics = bool(docs_snap)
    attention = False
    if has_snapshot_metrics:
        if audit_first_bad_id is not None:
            attention = True
        if isinstance(infected_files, int) and infected_files > 0:
            attention = True
        if isinstance(outbox_perm_failures, int) and outbox_perm_failures > 0:
            attention = True
        if isinstance(unclassified_ratio, float) and unclassified_ratio > 0:
            attention = True

    return {
        "pillar": "shine",
        "title": "Sạch sẽ (Shine)",
        "status": "attention" if attention else ("pass" if has_snapshot_metrics else "insufficient_evidence"),
        "dataStatus": snapshot.get("dataStatus", "synthetic") if snapshot and has_snapshot_metrics else "insufficient_evidence",
        "unclassifiedDocsCount": unclassified,
        "totalDocsCount": total_docs,
        "unclassifiedDocsRatio": unclassified_ratio,
        "draftBacklogMaxAgeDays": draft_age_days,
        "draftOverdueCount": draft_overdue,
        "auditVerifyFirstBadId": audit_first_bad_id,
        "infectedOrUnscannableFilesCount": infected_files,
        "outboxPermanentFailuresCount": outbox_perm_failures,
    }


def _has_spdx_mit(path: Path) -> bool:
    try:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            head = "".join(fh.readline() for _ in range(12))
        # REUSE-IgnoreStart
        return "SPDX-License-Identifier: MIT" in head
        # REUSE-IgnoreEnd
    except OSError:
        return False


def _read_env_example_flags(repo_root: Path) -> dict[str, dict[str, Any]]:
    env_path = repo_root / ".env.example"
    env_values: dict[str, str] = {}
    if env_path.is_file():
        for raw in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            env_values[key.strip()] = val.strip()

    flags_dir = repo_root / "apps" / "web" / "src" / "lib" / "flags"
    flag_files_found: list[str] = []
    if flags_dir.is_dir():
        flag_files_found = sorted(p.relative_to(repo_root).as_posix() for p in flags_dir.glob("*.ts"))

    inventory: dict[str, dict[str, Any]] = {}
    for flag in KNOWN_FEATURE_FLAGS:
        if flag in env_values:
            raw_val = env_values[flag]
            default_off = raw_val.lower() not in {"1", "true", "yes", "on"}
            inventory[flag] = {
                "source": ".env.example",
                "configuredDefault": raw_val or "<empty>",
                "defaultOff": default_off,
            }
        elif flag == "DXOS_DATA_LIFECYCLE":
            lifecycle_file = flags_dir / "data-lifecycle.ts"
            default_off = True
            if lifecycle_file.is_file():
                text = lifecycle_file.read_text(encoding="utf-8", errors="replace")
                default_off = "=== '1'" in text and "=== 'true'" in text
            inventory[flag] = {
                "source": "apps/web/src/lib/flags/data-lifecycle.ts" if lifecycle_file.is_file() else "policy_default",
                "configuredDefault": "false",
                "defaultOff": default_off,
            }
        else:
            inventory[flag] = {
                "source": "repo_default_absent_in_env_example",
                "configuredDefault": "<unset>",
                "defaultOff": True,
            }
    return {"flags": inventory, "flagModules": flag_files_found}


def _check_standardize(repo_root: Path) -> dict[str, Any]:
    checked_files: list[str] = []
    missing_spdx: list[str] = []

    for prefix in SPDX_SCAN_PREFIXES:
        target = repo_root / prefix
        if not target.exists():
            continue
        for path in sorted(target.rglob("*")):
            if not path.is_file():
                continue
            if path.suffix.lower() not in {".py", ".ts", ".tsx", ".sh", ".md", ".sql"}:
                continue
            rel = path.relative_to(repo_root).as_posix()
            checked_files.append(rel)
            if not _has_spdx_mit(path):
                missing_spdx.append(rel)

    flag_info = _read_env_example_flags(repo_root)
    any_flag_on = any(not meta["defaultOff"] for meta in flag_info["flags"].values())

    return {
        "pillar": "standardize",
        "title": "Săn sóc / Chuẩn hóa (Standardize)",
        "status": "attention" if (missing_spdx or any_flag_on) else "pass",
        "spdxCheckedCount": len(checked_files),
        "spdxCompliantCount": len(checked_files) - len(missing_spdx),
        "spdxMissingFiles": missing_spdx,
        "featureFlagsDefaultOff": not any_flag_on,
        "featureFlagInventory": flag_info["flags"],
        "flagModules": flag_info["flagModules"],
    }


def _check_sustain(
    repo_root: Path,
    snapshot: dict[str, Any] | None,
    audited_at: dt.datetime,
    retest_days: int,
) -> tuple[dict[str, Any], dt.datetime, bool]:
    legal_hold_port = repo_root / "apps" / "web" / "src" / "domain" / "governance" / "legal-hold.ts"
    lifecycle_flag = repo_root / "apps" / "web" / "src" / "lib" / "flags" / "data-lifecycle.ts"
    restore_script = repo_root / "scripts" / "restore-stack.sh"
    backup_script = repo_root / "scripts" / "backup-stack.sh"

    repo_legal_hold_present = legal_hold_port.is_file()
    lifecycle_flag_default_off = True
    if lifecycle_flag.is_file():
        content = lifecycle_flag.read_text(encoding="utf-8", errors="replace")
        lifecycle_flag_default_off = "=== '1'" in content and "=== 'true'" in content

    sustain_snap = (snapshot or {}).get("sustain", {})
    # Dry-run tooling ALWAYS keeps the legal-hold retention guard active:
    # zero deletions are permitted, and DXOS_DATA_LIFECYCLE remains default-off.
    legal_hold_guard_active = bool(
        READ_ONLY
        and DELETED_ITEMS_COUNT == 0
        and lifecycle_flag_default_off
        and sustain_snap.get("legalHoldGuardActive", True)
    )

    retest_due = audited_at + dt.timedelta(days=max(1, retest_days))
    pillar = {
        "pillar": "sustain",
        "title": "Sẵn sàng / Duy trì (Sustain)",
        "status": "pass" if legal_hold_guard_active else "attention",
        "legalHoldGuardActive": legal_hold_guard_active,
        "repoLegalHoldPortPresent": repo_legal_hold_present,
        "dataLifecycleFlagDefaultOff": lifecycle_flag_default_off,
        "backupRestoreScriptsPresent": backup_script.is_file() and restore_script.is_file(),
        "retestCadenceDays": max(1, retest_days),
        "retestDueAt": _iso_utc(retest_due),
        "snapshot": {
            "legalHoldRegistryActive": sustain_snap.get("legalHoldRegistryActive"),
            "activeHoldCount": sustain_snap.get("activeHoldCount"),
            "dataStatus": snapshot.get("dataStatus", "synthetic") if snapshot and sustain_snap else "insufficient_evidence",
        },
    }
    return pillar, retest_due, legal_hold_guard_active


def _resolve_overall_data_status(snapshot: dict[str, Any] | None) -> str:
    if not snapshot:
        return "insufficient_evidence"
    raw = str(snapshot.get("dataStatus", "synthetic")).strip()
    if raw in VALID_DATA_STATUSES:
        return raw
    return "insufficient_evidence"


def run_audit(
    repo_root: Path,
    snapshot: dict[str, Any] | None,
    owner: str,
    retest_days: int,
) -> dict[str, Any]:
    audited_at = _utc_now()
    git_sha = _detect_git_sha(repo_root)

    sort_res = _check_sort(repo_root, snapshot)
    order_res = _check_set_in_order(repo_root, snapshot)
    shine_res = _check_shine(snapshot)
    standardize_res = _check_standardize(repo_root)
    sustain_res, retest_due, legal_hold_guard_active = _check_sustain(
        repo_root, snapshot, audited_at, retest_days
    )

    pillars = {
        "sort": sort_res,
        "set_in_order": order_res,
        "shine": shine_res,
        "standardize": standardize_res,
        "sustain": sustain_res,
    }
    evidence_input = {
        "gitSha": git_sha,
        "readOnly": READ_ONLY,
        "deletedItemsCount": DELETED_ITEMS_COUNT,
        "legalHoldGuardActive": legal_hold_guard_active,
        # retestDueAt comes from the clock; hashing it would change the digest of an unchanged repo every second.
        "pillars": {**pillars, "sustain": {k: v for k, v in sustain_res.items() if k != "retestDueAt"}},
    }
    evidence_sha256 = hashlib.sha256(
        json.dumps(evidence_input, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ).hexdigest()

    return {
        "schemaVersion": "1.0.0",
        "reportType": "wp25-5s-dryrun-audit",
        "readOnly": READ_ONLY,
        "deletedItemsCount": DELETED_ITEMS_COUNT,
        "legalHoldGuardActive": legal_hold_guard_active,
        "dataStatus": _resolve_overall_data_status(snapshot),
        "gitSha": git_sha,
        "owner": owner,
        "auditedAt": _iso_utc(audited_at),
        "retestDueAt": _iso_utc(retest_due),
        "evidenceSha256": evidence_sha256,
        "pillars": pillars,
    }


def render_markdown(report: dict[str, Any]) -> str:
    pillars = report["pillars"]
    lines = [
        "<!--",
        # REUSE-IgnoreStart
        "SPDX-License-Identifier: MIT",
        "SPDX-FileCopyrightText: 2026 OpenTea Developers",
        # REUSE-IgnoreEnd
        "-->",
        "",
        "# WP25-02 — Báo cáo 5S Dry-Run & Kiểm toán Định kỳ",
        "",
        f"- **Read-Only:** `{str(report['readOnly']).lower()}`",
        f"- **Deleted Items Count:** `{report['deletedItemsCount']}`",
        f"- **Legal Hold Guard Active:** `{str(report['legalHoldGuardActive']).lower()}`",
        f"- **Data Status:** `{report['dataStatus']}`",
        f"- **Git SHA:** `{report['gitSha']}`",
        f"- **Owner:** `{report['owner']}`",
        f"- **Audited At:** `{report['auditedAt']}`",
        f"- **Retest Due At:** `{report['retestDueAt']}`",
        f"- **Evidence SHA-256:** `{report['evidenceSha256']}`",
        "",
        "## Tóm tắt 5 trụ cột 5S",
        "",
        "| Trụ cột | Tên | Trạng thái | Ghi chú chính |",
        "|---|---|---|---|",
        f"| `sort` | {pillars['sort']['title']} | `{pillars['sort']['status']}` | Stale/bak files: {pillars['sort']['staleBackupOrTempCount']} |",
        f"| `set_in_order` | {pillars['set_in_order']['title']} | `{pillars['set_in_order']['status']}` | Migrations checked: {pillars['set_in_order']['migrationsChecked']}, out-of-order: {len(pillars['set_in_order']['migrationsOutOfOrder'])} |",
        f"| `shine` | {pillars['shine']['title']} | `{pillars['shine']['status']}` | Unclassified ratio: {pillars['shine']['unclassifiedDocsRatio']}, dataStatus: `{pillars['shine']['dataStatus']}` |",
        f"| `standardize` | {pillars['standardize']['title']} | `{pillars['standardize']['status']}` | SPDX compliant: {pillars['standardize']['spdxCompliantCount']}/{pillars['standardize']['spdxCheckedCount']}, flags default-off: `{pillars['standardize']['featureFlagsDefaultOff']}` |",
        f"| `sustain` | {pillars['sustain']['title']} | `{pillars['sustain']['status']}` | Legal hold guard: `{pillars['sustain']['legalHoldGuardActive']}`, retest: `{report['retestDueAt']}` |",
        "",
    ]
    if pillars["sort"]["staleBackupOrTempFiles"]:
        lines.append("## Tệp rác / sao lưu phát hiện (`sort`)")
        lines.append("")
        for f in pillars["sort"]["staleBackupOrTempFiles"]:
            lines.append(f"- `{f}`")
        lines.append("")
    if pillars["standardize"]["spdxMissingFiles"]:
        lines.append("## Tệp thiếu header SPDX MIT (`standardize`)")
        lines.append("")
        for f in pillars["standardize"]["spdxMissingFiles"]:
            lines.append(f"- `{f}`")
        lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Non-destructive 5S dry-run audit (WP25-02).")
    parser.add_argument("--repo-root", default=".", help="Path to repository root to audit (read-only).")
    parser.add_argument("--snapshot-json", default=None, help="Optional JSON snapshot with synthetic DB/storage metrics.")
    parser.add_argument("--owner", default="DevOps/Data", help="Audit owner role or identifier.")
    parser.add_argument("--retest-days", type=int, default=30, help="Days until next scheduled retest.")
    parser.add_argument("--output-json", default=None, help="Optional path to write JSON report.")
    parser.add_argument("--output-md", default=None, help="Optional path to write Markdown report.")
    args = parser.parse_args(argv)

    repo_root = Path(args.repo_root).resolve()
    if not repo_root.is_dir():
        print(f"Repository root does not exist: {repo_root}", file=sys.stderr)
        return 2

    snapshot: dict[str, Any] | None = None
    if args.snapshot_json:
        snap_path = Path(args.snapshot_json)
        snapshot = json.loads(snap_path.read_text(encoding="utf-8"))

    report = run_audit(
        repo_root=repo_root,
        snapshot=snapshot,
        owner=args.owner,
        retest_days=args.retest_days,
    )

    if args.output_json:
        out_json = Path(args.output_json)
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if args.output_md:
        out_md = Path(args.output_md)
        out_md.parent.mkdir(parents=True, exist_ok=True)
        out_md.write_text(render_markdown(report), encoding="utf-8")

    if not args.output_json and not args.output_md:
        print(json.dumps(report, indent=2, ensure_ascii=False))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

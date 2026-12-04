# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Role-scoped tenant export with manifest/SHA-256 & sandbox import verifier (WP07-03 / PF-42)."""

from __future__ import annotations

import argparse
from collections import defaultdict
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
from typing import Any, Mapping, Sequence
import uuid

EXPORT_CALLER_ROLES: tuple[str, ...] = (
    "platform_admin",
    "manager",
    "officer",
    "accountant",
    "farmer",
)
RESTRICTED_APPROVAL_ROLES: frozenset[str] = frozenset({"platform_admin", "manager"})
INTERNAL_DENIED_ROLES: frozenset[str] = frozenset({"accountant", "farmer"})
DOCUMENT_SENSITIVITIES: tuple[str, ...] = ("PUBLIC", "INTERNAL", "CONFIDENTIAL", "RESTRICTED")
ALLOWED_FORMATS: list[str] = ["json", "csv"]
ALLOWED_DATA_STATUSES: frozenset[str] = frozenset({"real", "synthetic", "insufficient_evidence"})

DATASET_NAME_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
PII_FIELD_KEYS: frozenset[str] = frozenset(
    {
        "bankAccount",
        "bank_account",
        "nationalId",
        "national_id",
        "cccd",
        "phone",
        "phoneNumber",
        "phone_number",
    }
)


class TenantExportError(Exception):
    """Base error for tenant export and sandbox verification failures."""


class CrossTenantExportError(TenantExportError):
    """Raised when any record or manifest references a foreign tenant."""


class ExportAuthorizationError(TenantExportError):
    """Raised when caller role lacks permission for the requested export scope."""


class ExportChecksumMismatchError(TenantExportError):
    """Raised when manifest schema, file presence, row count, or SHA-256 fails verification."""


def normalize_sensitivity(sensitivity: Any) -> str:
    """PO Item 12: unclassified (None/empty) defaults to CONFIDENTIAL."""
    if sensitivity is None:
        return "CONFIDENTIAL"
    normalized = str(sensitivity).strip().upper()
    if not normalized:
        return "CONFIDENTIAL"
    if normalized == "SECRET":
        return "RESTRICTED"
    if normalized in DOCUMENT_SENSITIVITIES:
        return normalized
    return "CONFIDENTIAL"


def can_role_export_record(
    role: str,
    sensitivity: Any,
    include_restricted_with_approval: bool = False,
) -> bool:
    if role not in EXPORT_CALLER_ROLES:
        return False
    level = normalize_sensitivity(sensitivity)
    if level == "PUBLIC":
        return True
    if level == "INTERNAL":
        return role not in INTERNAL_DENIED_ROLES
    return role in RESTRICTED_APPROVAL_ROLES and include_restricted_with_approval is True


def _mask_pii_value(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        return ""
    if len(trimmed) <= 4:
        return "*" * len(trimmed)
    return ("*" * (len(trimmed) - 4)) + trimmed[-4:]


def mask_export_record_for_role(
    record: Mapping[str, Any],
    role: str,
    include_restricted_with_approval: bool = False,
) -> dict[str, Any]:
    has_unmasked_pii = (
        role in RESTRICTED_APPROVAL_ROLES and include_restricted_with_approval is True
    )
    raw_fields = record.get("fields") or {}
    sorted_fields: dict[str, Any] = {}
    for key in sorted(raw_fields.keys()):
        val = raw_fields[key]
        if not has_unmasked_pii and key in PII_FIELD_KEYS and isinstance(val, str):
            sorted_fields[key] = _mask_pii_value(val)
        else:
            sorted_fields[key] = val

    bank_account = record.get("bank_account", record.get("bankAccount"))
    national_id = record.get("national_id", record.get("nationalId"))
    phone = record.get("phone")

    if not has_unmasked_pii:
        if isinstance(bank_account, str):
            bank_account = _mask_pii_value(bank_account)
        if isinstance(national_id, str):
            national_id = _mask_pii_value(national_id)
        if isinstance(phone, str):
            phone = _mask_pii_value(phone)

    return {
        "id": str(record["id"]),
        "htx_profile_id": str(record.get("htx_profile_id") or record.get("htxProfileId") or ""),
        "dataset": str(record["dataset"]),
        "sensitivity": normalize_sensitivity(record.get("sensitivity")),
        "bank_account": bank_account,
        "national_id": national_id,
        "phone": phone,
        "fields": sorted_fields,
    }


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def export_tenant_bundle(
    htx_profile_id: str,
    role: str,
    records: Sequence[Mapping[str, Any]],
    output_dir: str | Path,
    *,
    data_status: str = "synthetic",
    export_id: str | None = None,
    exported_at: str | None = None,
    include_restricted_with_approval: bool = False,
) -> dict[str, Any]:
    """Export role-scoped tenant records to JSON + CSV with a SHA-256 manifest."""
    if not isinstance(htx_profile_id, str) or not htx_profile_id.strip():
        raise TenantExportError("htx_profile_id is required")
    if role not in EXPORT_CALLER_ROLES:
        raise ExportAuthorizationError(f"Unsupported export caller role: {role}")
    if data_status not in ALLOWED_DATA_STATUSES:
        raise TenantExportError(f"Invalid data_status: {data_status}")
    if include_restricted_with_approval and role not in RESTRICTED_APPROVAL_ROLES:
        raise ExportAuthorizationError(
            f"Role '{role}' cannot request restricted export approval."
        )

    # Strict tenant isolation check over ALL input records before filtering.
    for rec in records:
        rec_id = rec.get("id", "<unknown>")
        rec_htx = rec.get("htx_profile_id", rec.get("htxProfileId"))
        if not rec_htx or rec_htx != htx_profile_id:
            raise CrossTenantExportError(
                f"Cross-tenant record detected ({rec_id}): expected '{htx_profile_id}', got '{rec_htx}'."
            )
        dataset = str(rec.get("dataset", ""))
        if not DATASET_NAME_RE.fullmatch(dataset):
            raise TenantExportError(f"Invalid dataset name '{dataset}'")

    out_root = Path(output_dir)
    datasets_dir = out_root / "datasets"
    datasets_dir.mkdir(parents=True, exist_ok=True)

    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    excluded_count = 0
    for rec in records:
        if not can_role_export_record(role, rec.get("sensitivity"), include_restricted_with_approval):
            excluded_count += 1
            continue
        masked = mask_export_record_for_role(rec, role, include_restricted_with_approval)
        grouped[masked["dataset"]].append(masked)

    manifest_files: list[dict[str, Any]] = []
    for dataset in sorted(grouped.keys()):
        rows = sorted(grouped[dataset], key=lambda item: item["id"])

        json_rel = f"datasets/{dataset}.json"
        json_path = out_root / json_rel
        json_bytes = (json.dumps(rows, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        json_path.write_bytes(json_bytes)
        manifest_files.append(
            {
                "path": json_rel,
                "format": "json",
                "dataset": dataset,
                "row_count": len(rows),
                "sha256": _sha256_bytes(json_bytes),
            }
        )

        csv_rel = f"datasets/{dataset}.csv"
        csv_path = out_root / csv_rel
        field_keys = sorted({k for row in rows for k in row["fields"].keys()})
        headers = [
            "id",
            "htx_profile_id",
            "dataset",
            "sensitivity",
            "bank_account",
            "national_id",
            "phone",
            *[f"fields.{k}" for k in field_keys],
        ]
        with csv_path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerow(headers)
            for row in rows:
                writer.writerow(
                    [
                        row["id"],
                        row["htx_profile_id"],
                        row["dataset"],
                        row["sensitivity"],
                        "" if row["bank_account"] is None else str(row["bank_account"]),
                        "" if row["national_id"] is None else str(row["national_id"]),
                        "" if row["phone"] is None else str(row["phone"]),
                        *[
                            "" if row["fields"].get(k) is None else str(row["fields"].get(k))
                            for k in field_keys
                        ],
                    ]
                )
        csv_bytes = csv_path.read_bytes()
        manifest_files.append(
            {
                "path": csv_rel,
                "format": "csv",
                "dataset": dataset,
                "row_count": len(rows),
                "sha256": _sha256_bytes(csv_bytes),
            }
        )

    manifest = {
        "export_id": export_id or f"exp-{uuid.uuid4().hex[:12]}",
        "htx_profile_id": htx_profile_id,
        "exported_at": exported_at or datetime.now(timezone.utc).isoformat(),
        "exported_by_role": role,
        "data_status": data_status,
        "allowed_formats": list(ALLOWED_FORMATS),
        "excluded_count": excluded_count,
        "files": manifest_files,
    }
    manifest_path = out_root / "manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return manifest


def _resolve_bundle_file(bundle_root: Path, rel_path: str) -> Path:
    if not isinstance(rel_path, str) or not re.fullmatch(
        r"datasets/[a-zA-Z0-9_-]{1,64}\.(json|csv)", rel_path
    ):
        raise ExportChecksumMismatchError(f"Invalid manifest file path: '{rel_path}'")
    resolved = (bundle_root / rel_path).resolve()
    root_resolved = bundle_root.resolve()
    if root_resolved not in resolved.parents:
        raise ExportChecksumMismatchError(f"Path escapes bundle directory: '{rel_path}'")
    return resolved


def verify_and_dry_run_import(
    bundle_dir: str | Path,
    target_sandbox_htx: str,
) -> dict[str, Any]:
    """Verify manifest checksums and zero cross-tenant rows before sandbox dry-run import."""
    bundle_root = Path(bundle_dir)
    manifest_path = bundle_root / "manifest.json"
    if not manifest_path.is_file():
        raise ExportChecksumMismatchError(f"Missing manifest.json in {bundle_root}")

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ExportChecksumMismatchError(f"Invalid manifest.json: {exc}") from exc

    if not isinstance(manifest, dict):
        raise ExportChecksumMismatchError("Manifest must be a JSON object.")

    manifest_htx = manifest.get("htx_profile_id")
    if manifest_htx != target_sandbox_htx:
        raise CrossTenantExportError(
            f"Manifest htx_profile_id '{manifest_htx}' does not match sandbox target '{target_sandbox_htx}'."
        )

    allowed_formats = manifest.get("allowed_formats")
    if not isinstance(allowed_formats, list) or any(fmt not in ALLOWED_FORMATS for fmt in allowed_formats):
        raise ExportChecksumMismatchError("Manifest contains unsupported formats.")

    data_status = manifest.get("data_status")
    if data_status not in ALLOWED_DATA_STATUSES:
        raise ExportChecksumMismatchError(f"Manifest has invalid data_status: {data_status}")

    files = manifest.get("files")
    if not isinstance(files, list):
        raise ExportChecksumMismatchError("Manifest 'files' must be a list.")

    manifest_paths = {
        entry.get("path") for entry in files if isinstance(entry, dict) and isinstance(entry.get("path"), str)
    }
    datasets_dir = bundle_root / "datasets"
    if datasets_dir.is_dir():
        for existing in datasets_dir.iterdir():
            if existing.is_file() and f"datasets/{existing.name}" not in manifest_paths:
                raise ExportChecksumMismatchError(
                    f"Unlisted artifact present in bundle: 'datasets/{existing.name}'."
                )

    total_rows = 0
    datasets_seen: set[str] = set()
    for entry in files:
        if not isinstance(entry, dict):
            raise ExportChecksumMismatchError("Manifest file entry must be an object.")
        rel_path = entry.get("path", "")
        fmt = entry.get("format")
        expected_sha = entry.get("sha256")
        expected_rows = entry.get("row_count")

        file_path = _resolve_bundle_file(bundle_root, rel_path)
        if not file_path.is_file():
            raise ExportChecksumMismatchError(f"Missing artifact file: {rel_path}")

        raw_bytes = file_path.read_bytes()
        actual_sha = _sha256_bytes(raw_bytes)
        if actual_sha != expected_sha:
            raise ExportChecksumMismatchError(
                f"SHA-256 mismatch for '{rel_path}': expected {expected_sha}, got {actual_sha}."
            )

        if fmt == "json":
            try:
                rows = json.loads(raw_bytes.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ExportChecksumMismatchError(f"Invalid JSON artifact '{rel_path}': {exc}") from exc
            if not isinstance(rows, list):
                raise ExportChecksumMismatchError(f"JSON artifact '{rel_path}' must be a list.")
            if len(rows) != expected_rows:
                raise ExportChecksumMismatchError(
                    f"Row count mismatch in '{rel_path}': expected {expected_rows}, got {len(rows)}."
                )
            for row in rows:
                row_htx = row.get("htx_profile_id") if isinstance(row, dict) else None
                if row_htx != target_sandbox_htx:
                    raise CrossTenantExportError(
                        f"Cross-tenant row in '{rel_path}': expected '{target_sandbox_htx}', got '{row_htx}'."
                    )
            total_rows += len(rows)
        elif fmt == "csv":
            with file_path.open("r", encoding="utf-8", newline="") as handle:
                reader = csv.DictReader(handle)
                if not reader.fieldnames or "htx_profile_id" not in reader.fieldnames:
                    raise ExportChecksumMismatchError(
                        f"CSV artifact '{rel_path}' missing htx_profile_id column."
                    )
                csv_rows = list(reader)
            if len(csv_rows) != expected_rows:
                raise ExportChecksumMismatchError(
                    f"Row count mismatch in '{rel_path}': expected {expected_rows}, got {len(csv_rows)}."
                )
            for row in csv_rows:
                row_htx = row.get("htx_profile_id")
                if row_htx != target_sandbox_htx:
                    raise CrossTenantExportError(
                        f"Cross-tenant row in '{rel_path}': expected '{target_sandbox_htx}', got '{row_htx}'."
                    )
            total_rows += len(csv_rows)
        else:
            raise ExportChecksumMismatchError(f"Unsupported file format '{fmt}' in manifest.")

        if isinstance(entry.get("dataset"), str):
            datasets_seen.add(entry["dataset"])

    return {
        "status": "verified_for_sandbox_import",
        "htx_profile_id": target_sandbox_htx,
        "data_status": data_status,
        "files": len(files),
        "rows": total_rows,
        "datasets": sorted(datasets_seen),
    }


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m dxos_cli.tenant_export",
        description="Role-scoped tenant export and sandbox dry-run import verifier.",
    )
    sub = parser.add_subparsers(dest="subcommand", required=True)

    exp = sub.add_parser("export", help="Export records JSON file into a role-scoped bundle.")
    exp.add_argument("--htx", required=True, help="HTX profile ID")
    exp.add_argument("--role", required=True, choices=EXPORT_CALLER_ROLES, help="Caller role")
    exp.add_argument("--records-json", required=True, help="Path to JSON array of input records")
    exp.add_argument("--output-dir", required=True, help="Bundle output directory")
    exp.add_argument("--data-status", default="synthetic", choices=sorted(ALLOWED_DATA_STATUSES))
    exp.add_argument("--include-restricted-with-approval", action="store_true")

    ver = sub.add_parser("verify", help="Verify checksums and dry-run import into target sandbox HTX.")
    ver.add_argument("--bundle-dir", required=True, help="Bundle directory containing manifest.json")
    ver.add_argument("--target-htx", required=True, help="Target sandbox HTX profile ID")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    try:
        if args.subcommand == "export":
            records = json.loads(Path(args.records_json).read_text(encoding="utf-8"))
            if not isinstance(records, list):
                raise TenantExportError("--records-json must contain a JSON array.")
            manifest = export_tenant_bundle(
                args.htx,
                args.role,
                records,
                args.output_dir,
                data_status=args.data_status,
                include_restricted_with_approval=args.include_restricted_with_approval,
            )
            print(json.dumps(manifest, ensure_ascii=False, indent=2))
            return 0
        if args.subcommand == "verify":
            result = verify_and_dry_run_import(args.bundle_dir, args.target_htx)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
    except TenantExportError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

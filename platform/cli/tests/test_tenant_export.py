# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import hashlib
import json
from pathlib import Path
import subprocess
import sys

import pytest

from dxos_cli.tenant_export import (
    CrossTenantExportError,
    ExportAuthorizationError,
    ExportChecksumMismatchError,
    export_tenant_bundle,
    verify_and_dry_run_import,
)

HTX_TC = "htx-tc-01"
HTX_OTHER = "htx-other-99"


def _sample_records() -> list[dict]:
    return [
        {
            "id": "rec-public-1",
            "htx_profile_id": HTX_TC,
            "dataset": "certificates",
            "sensitivity": "PUBLIC",
            "bank_account": "1900123456789",
            "national_id": "001099012345",
            "phone": "0912345678",
            "fields": {"certificate_code": "CERT-TC-01", "note": "Hợp lệ, đã duyệt"},
        },
        {
            "id": "rec-internal-1",
            "htx_profile_id": HTX_TC,
            "dataset": "lots",
            "sensitivity": "INTERNAL",
            "phone": "0987654321",
            "fields": {"lot_code": "LOT-TC-01"},
        },
        {
            "id": "rec-unclassified-1",
            "htx_profile_id": HTX_TC,
            "dataset": "lots",
            "sensitivity": None,
            "fields": {"lot_code": "LOT-TC-02"},
        },
        {
            "id": "rec-restricted-1",
            "htx_profile_id": HTX_TC,
            "dataset": "members",
            "sensitivity": "RESTRICTED",
            "bank_account": "888812345678",
            "national_id": "001099099999",
            "phone": "0901112233",
            "fields": {"member_code": "MEM-01"},
        },
    ]


def test_export_and_verify_dry_run_import_passes(tmp_path: Path):
    bundle_dir = tmp_path / "bundle-officer"
    manifest = export_tenant_bundle(
        HTX_TC,
        "officer",
        _sample_records(),
        bundle_dir,
        data_status="synthetic",
        export_id="exp-py-01",
        exported_at="2026-12-04T00:00:00Z",
    )

    assert manifest["htx_profile_id"] == HTX_TC
    assert manifest["data_status"] == "synthetic"
    assert manifest["allowed_formats"] == ["json", "csv"]
    assert manifest["excluded_count"] == 2  # unclassified->CONFIDENTIAL + RESTRICTED
    assert (bundle_dir / "manifest.json").is_file()
    assert (bundle_dir / "datasets" / "certificates.csv").is_file()
    assert (bundle_dir / "datasets" / "certificates.json").is_file()

    # Raw PII must be masked for officer
    certs_csv = (bundle_dir / "datasets" / "certificates.csv").read_text(encoding="utf-8")
    assert "1900123456789" not in certs_csv
    assert "001099012345" not in certs_csv
    assert "0912345678" not in certs_csv
    assert "*********6789" in certs_csv

    result = verify_and_dry_run_import(bundle_dir, HTX_TC)
    assert result == {
        "status": "verified_for_sandbox_import",
        "htx_profile_id": HTX_TC,
        "data_status": "synthetic",
        "files": 4,
        "rows": 4,
        "datasets": ["certificates", "lots"],
    }


def test_export_rejects_cross_tenant_and_enforces_po_item_13_for_accountant_and_farmer(tmp_path: Path):
    bad_records = _sample_records() + [
        {
            "id": "rec-foreign",
            "htx_profile_id": HTX_OTHER,
            "dataset": "certificates",
            "sensitivity": "PUBLIC",
            "fields": {},
        }
    ]
    with pytest.raises(CrossTenantExportError):
        export_tenant_bundle(HTX_TC, "manager", bad_records, tmp_path / "bad")

    for role in ("accountant", "farmer"):
        out = tmp_path / f"bundle-{role}"
        manifest = export_tenant_bundle(HTX_TC, role, _sample_records(), out)
        datasets = {entry["dataset"] for entry in manifest["files"]}
        assert datasets == {"certificates"}  # INTERNAL excluded
        assert manifest["excluded_count"] == 3

        with pytest.raises(ExportAuthorizationError):
            export_tenant_bundle(
                HTX_TC,
                role,
                _sample_records(),
                tmp_path / f"unauth-{role}",
                include_restricted_with_approval=True,
            )


def test_verify_detects_tampered_csv_json_and_cross_tenant_mismatch(tmp_path: Path):
    bundle_dir = tmp_path / "bundle"
    export_tenant_bundle(HTX_TC, "officer", _sample_records(), bundle_dir)

    # 1. Mismatched sandbox HTX
    with pytest.raises(CrossTenantExportError):
        verify_and_dry_run_import(bundle_dir, HTX_OTHER)

    # 2. Tamper CSV content -> ExportChecksumMismatchError
    csv_path = bundle_dir / "datasets" / "certificates.csv"
    original_csv = csv_path.read_text(encoding="utf-8")
    csv_path.write_text(original_csv.replace("CERT-TC-01", "CERT-TAMPER"), encoding="utf-8")
    with pytest.raises(ExportChecksumMismatchError, match="SHA-256 mismatch"):
        verify_and_dry_run_import(bundle_dir, HTX_TC)
    csv_path.write_text(original_csv, encoding="utf-8")

    # 3. Tamper JSON row to inject foreign tenant + update checksum -> CrossTenantExportError
    json_path = bundle_dir / "datasets" / "certificates.json"
    tampered_rows = [
        {
            "id": "rec-public-1",
            "htx_profile_id": HTX_OTHER,
            "dataset": "certificates",
            "sensitivity": "PUBLIC",
            "bank_account": None,
            "national_id": None,
            "phone": None,
            "fields": {},
        }
    ]
    tampered_bytes = (json.dumps(tampered_rows, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    json_path.write_bytes(tampered_bytes)

    manifest_path = bundle_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for entry in manifest["files"]:
        if entry["path"] == "datasets/certificates.json":
            entry["sha256"] = hashlib.sha256(tampered_bytes).hexdigest()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    with pytest.raises(CrossTenantExportError, match="Cross-tenant row"):
        verify_and_dry_run_import(bundle_dir, HTX_TC)


def test_cli_entrypoint_returns_zero_on_valid_and_nonzero_on_tamper(tmp_path: Path):
    records_file = tmp_path / "records.json"
    records_file.write_text(json.dumps(_sample_records(), ensure_ascii=False), encoding="utf-8")
    bundle_dir = tmp_path / "cli-bundle"
    cli_root = Path(__file__).resolve().parents[1]

    export_proc = subprocess.run(
        [
            sys.executable,
            "-m",
            "dxos_cli.tenant_export",
            "export",
            "--htx",
            HTX_TC,
            "--role",
            "manager",
            "--records-json",
            str(records_file),
            "--output-dir",
            str(bundle_dir),
        ],
        cwd=str(cli_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert export_proc.returncode == 0, export_proc.stderr

    verify_ok = subprocess.run(
        [
            sys.executable,
            "-m",
            "dxos_cli.tenant_export",
            "verify",
            "--bundle-dir",
            str(bundle_dir),
            "--target-htx",
            HTX_TC,
        ],
        cwd=str(cli_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert verify_ok.returncode == 0, verify_ok.stderr
    assert json.loads(verify_ok.stdout)["status"] == "verified_for_sandbox_import"

    # Tamper CSV and re-run CLI verify -> non-zero exit
    csv_path = bundle_dir / "datasets" / "lots.csv"
    csv_path.write_text(csv_path.read_text(encoding="utf-8") + "\n", encoding="utf-8")
    verify_bad = subprocess.run(
        [
            sys.executable,
            "-m",
            "dxos_cli.tenant_export",
            "verify",
            "--bundle-dir",
            str(bundle_dir),
            "--target-htx",
            HTX_TC,
        ],
        cwd=str(cli_root),
        capture_output=True,
        text=True,
        check=False,
    )
    assert verify_bad.returncode != 0
    assert "ERROR:" in verify_bad.stderr

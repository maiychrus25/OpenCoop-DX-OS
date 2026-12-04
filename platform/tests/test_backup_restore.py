# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""End-to-end tests for WP23-02 backup-stack.sh and restore-stack.sh using stub binaries."""

import hashlib
import json
import os
import stat
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
BACKUP_SCRIPT = ROOT / "scripts" / "backup-stack.sh"
RESTORE_SCRIPT = ROOT / "scripts" / "restore-stack.sh"


def _make_executable(path: Path, content: str) -> Path:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return path


def _setup_stubs(tmp_path: Path, verify_output: str = "42|\n", verify_exit: int = 0) -> dict[str, Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    log_file = tmp_path / "calls.log"

    pg_dump = _make_executable(
        bin_dir / "pg_dump",
        f"""#!/usr/bin/env bash
set -euo pipefail
echo "pg_dump $*" >> "{log_file}"
out_file=""
for arg in "$@"; do
  case "$arg" in
    --file=*) out_file="${{arg#--file=}}" ;;
  esac
done
if [ -z "$out_file" ]; then
  echo "missing --file=" >&2
  exit 1
fi
db_name="${{@: -1}}"
printf 'PGDMP_STUB_%s\\n' "$db_name" > "$out_file"
""",
    )

    pg_restore = _make_executable(
        bin_dir / "pg_restore",
        f"""#!/usr/bin/env bash
set -euo pipefail
echo "pg_restore $*" >> "{log_file}"
""",
    )

    psql = _make_executable(
        bin_dir / "psql",
        f"""#!/usr/bin/env bash
set -euo pipefail
echo "psql $*" >> "{log_file}"
printf '%s' "{verify_output}"
exit {verify_exit}
""",
    )

    return {
        "bin_dir": bin_dir,
        "log_file": log_file,
        "pg_dump": pg_dump,
        "pg_restore": pg_restore,
        "psql": psql,
    }


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_backup_and_restore_happy_path(tmp_path: Path) -> None:
    stubs = _setup_stubs(tmp_path)
    store_dir = tmp_path / "seaweedfs"
    store_dir.mkdir()
    (store_dir / "sample.parquet").write_bytes(b"parquet-stub")

    backup_dir = tmp_path / "backup"
    report_file = tmp_path / "report" / "recovery.json"

    env = os.environ.copy()
    env["PATH"] = f"{stubs['bin_dir']}:{env.get('PATH', '')}"
    env["PG_DUMP_BIN"] = str(stubs["pg_dump"])
    env["PG_RESTORE_BIN"] = str(stubs["pg_restore"])
    env["PSQL_BIN"] = str(stubs["psql"])

    backup_res = subprocess.run(
        [
            str(BACKUP_SCRIPT),
            "--output-dir",
            str(backup_dir),
            "--object-store-dir",
            str(store_dir),
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert backup_res.returncode == 0, backup_res.stderr

    manifest_path = backup_dir / "manifest.json"
    assert manifest_path.is_file()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    assert manifest["createdAt"].endswith("Z")
    assert manifest["gitSha"]
    assert set(manifest["databases"]) == {"agrimarket", "keycloak"}
    assert manifest["pilotTargets"] == {
        "rpoHours": 24,
        "rtoHours": 2,
        "status": "pilot_reference_target_not_sla",
    }
    file_map = {item["path"]: item["sha256"] for item in manifest["files"]}
    assert {"agrimarket.dump", "keycloak.dump", "minio-metadata.json", "minio-metadata.tar.gz"} <= set(file_map)
    for rel, digest in file_map.items():
        assert _sha256(backup_dir / rel) == digest

    restore_res = subprocess.run(
        [
            str(RESTORE_SCRIPT),
            "--backup-dir",
            str(backup_dir),
            "--confirm-non-production",
            "--report-file",
            str(report_file),
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert restore_res.returncode == 0, restore_res.stderr

    calls = stubs["log_file"].read_text(encoding="utf-8")
    assert "--format=custom" in calls
    assert "pg_restore" in calls
    assert "SELECT * FROM audit.verify_chain();" in calls

    assert report_file.is_file()
    report = json.loads(report_file.read_text(encoding="utf-8"))
    assert isinstance(report["rtoSeconds"], (int, float))
    assert isinstance(report["rpoSeconds"], (int, float))
    assert report["auditChainVerified"] is True
    assert report["auditChainChecked"] == 42
    assert report["targetClassification"] == "pilot_reference_target_not_sla"


def test_restore_refuses_without_confirm_non_production(tmp_path: Path) -> None:
    stubs = _setup_stubs(tmp_path)
    backup_dir = tmp_path / "backup"
    env = os.environ.copy()
    env["PG_DUMP_BIN"] = str(stubs["pg_dump"])
    env["PG_RESTORE_BIN"] = str(stubs["pg_restore"])
    env["PSQL_BIN"] = str(stubs["psql"])

    subprocess.run(
        [str(BACKUP_SCRIPT), "--output-dir", str(backup_dir)],
        cwd=str(ROOT),
        env=env,
        check=True,
        capture_output=True,
    )
    stubs["log_file"].write_text("", encoding="utf-8")

    res = subprocess.run(
        [str(RESTORE_SCRIPT), "--backup-dir", str(backup_dir)],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert res.returncode != 0
    assert "--confirm-non-production" in res.stderr
    assert "pg_restore" not in stubs["log_file"].read_text(encoding="utf-8")


@pytest.mark.parametrize("env_key", ["DXOS_ENV", "APP_ENV"])
def test_restore_refuses_production_without_emergency_flag(tmp_path: Path, env_key: str) -> None:
    stubs = _setup_stubs(tmp_path)
    backup_dir = tmp_path / "backup"
    env = os.environ.copy()
    env["PG_DUMP_BIN"] = str(stubs["pg_dump"])
    env["PG_RESTORE_BIN"] = str(stubs["pg_restore"])
    env["PSQL_BIN"] = str(stubs["psql"])

    subprocess.run(
        [str(BACKUP_SCRIPT), "--output-dir", str(backup_dir)],
        cwd=str(ROOT),
        env=env,
        check=True,
        capture_output=True,
    )
    stubs["log_file"].write_text("", encoding="utf-8")

    env[env_key] = "production"
    res = subprocess.run(
        [
            str(RESTORE_SCRIPT),
            "--backup-dir",
            str(backup_dir),
            "--confirm-non-production",
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert res.returncode != 0
    assert "--allow-emergency-dr-drill" in res.stderr
    assert "pg_restore" not in stubs["log_file"].read_text(encoding="utf-8")


def test_restore_aborts_on_checksum_mismatch_before_pg_restore(tmp_path: Path) -> None:
    stubs = _setup_stubs(tmp_path)
    backup_dir = tmp_path / "backup"
    env = os.environ.copy()
    env["PG_DUMP_BIN"] = str(stubs["pg_dump"])
    env["PG_RESTORE_BIN"] = str(stubs["pg_restore"])
    env["PSQL_BIN"] = str(stubs["psql"])

    subprocess.run(
        [str(BACKUP_SCRIPT), "--output-dir", str(backup_dir)],
        cwd=str(ROOT),
        env=env,
        check=True,
        capture_output=True,
    )
    stubs["log_file"].write_text("", encoding="utf-8")

    # Corrupt the agrimarket dump after manifest generation.
    (backup_dir / "agrimarket.dump").write_bytes(b"CORRUPTED_BYTES")

    res = subprocess.run(
        [
            str(RESTORE_SCRIPT),
            "--backup-dir",
            str(backup_dir),
            "--confirm-non-production",
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert res.returncode != 0
    assert "Checksum mismatch" in res.stderr
    assert "pg_restore" not in stubs["log_file"].read_text(encoding="utf-8")


def test_restore_fails_when_audit_verify_chain_reports_broken_event(tmp_path: Path) -> None:
    stubs = _setup_stubs(tmp_path, verify_output="15|15\n", verify_exit=0)
    backup_dir = tmp_path / "backup"
    env = os.environ.copy()
    env["PG_DUMP_BIN"] = str(stubs["pg_dump"])
    env["PG_RESTORE_BIN"] = str(stubs["pg_restore"])
    env["PSQL_BIN"] = str(stubs["psql"])

    subprocess.run(
        [str(BACKUP_SCRIPT), "--output-dir", str(backup_dir)],
        cwd=str(ROOT),
        env=env,
        check=True,
        capture_output=True,
    )

    res = subprocess.run(
        [
            str(RESTORE_SCRIPT),
            "--backup-dir",
            str(backup_dir),
            "--confirm-non-production",
        ],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    assert res.returncode != 0
    assert "Audit hash chain verification failed" in res.stderr
    assert not (backup_dir / "recovery-report.json").exists()

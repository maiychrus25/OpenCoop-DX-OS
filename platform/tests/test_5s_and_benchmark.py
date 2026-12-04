# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Tests for WP25-02 scripts/audit-5s-dryrun.py and scripts/benchmark-staging.py."""

from __future__ import annotations

import datetime as dt
import importlib.util
import json
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AUDIT_SCRIPT = ROOT / "scripts" / "audit-5s-dryrun.py"
BENCHMARK_SCRIPT = ROOT / "scripts" / "benchmark-staging.py"


def _make_sample_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "sample-repo"
    (repo / "apps" / "web" / "prisma" / "migrations" / "20261201000000_init").mkdir(parents=True)
    (repo / "apps" / "web" / "prisma" / "migrations" / "20261202000000_next").mkdir(parents=True)
    for para_dir in ("1-projects", "2-areas", "3-resources", "4-archives"):
        (repo / "docs" / "templates" / "para-tea-cooperative" / para_dir).mkdir(parents=True)

    (repo / "apps" / "web" / "src" / "lib" / "flags").mkdir(parents=True)
    (repo / "apps" / "web" / "src" / "lib" / "flags" / "data-lifecycle.ts").write_text(
        # REUSE-IgnoreStart
        "// SPDX-License-Identifier: MIT\n"
        "// SPDX-FileCopyrightText: 2026 OpenTea Developers\n"
        # REUSE-IgnoreEnd
        "export function isDataLifecycleEnabled() { return process.env.DXOS_DATA_LIFECYCLE === '1' || process.env.DXOS_DATA_LIFECYCLE === 'true' }\n",
        encoding="utf-8",
    )
    (repo / "apps" / "web" / "src" / "domain" / "governance").mkdir(parents=True)
    (repo / "apps" / "web" / "src" / "domain" / "governance" / "legal-hold.ts").write_text(
        # REUSE-IgnoreStart
        "// SPDX-License-Identifier: MIT\n"
        "// SPDX-FileCopyrightText: 2026 OpenTea Developers\n"
        # REUSE-IgnoreEnd
        "export interface LegalHoldPort {}\n",
        encoding="utf-8",
    )
    (repo / ".env.example").write_text("DXOS_DATA_LIFECYCLE=\nDXOS_EXTERNAL_LLM=\n", encoding="utf-8")

    # Dummy stale/bak files that MUST NOT be deleted
    (repo / "stale-draft.bak").write_text("backup content", encoding="utf-8")
    (repo / "notes-copy.md").write_text("copy content", encoding="utf-8")
    return repo


def test_audit_5s_dryrun_non_destructive_and_catches_bak(tmp_path: Path) -> None:
    repo = _make_sample_repo(tmp_path)
    bak_file = repo / "stale-draft.bak"
    copy_file = repo / "notes-copy.md"
    out_json = tmp_path / "out" / "audit-5s.json"
    out_md = tmp_path / "out" / "audit-5s.md"

    proc = subprocess.run(
        [
            sys.executable,
            str(AUDIT_SCRIPT),
            "--repo-root",
            str(repo),
            "--owner",
            "DevOps-Test",
            "--retest-days",
            "14",
            "--output-json",
            str(out_json),
            "--output-md",
            str(out_md),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr

    # Strictly non-destructive: dummy files must still exist
    assert bak_file.is_file()
    assert copy_file.is_file()
    assert out_json.is_file()
    assert out_md.is_file()

    report = json.loads(out_json.read_text(encoding="utf-8"))
    assert report["readOnly"] is True
    assert report["deletedItemsCount"] == 0
    assert report["legalHoldGuardActive"] is True
    assert report["owner"] == "DevOps-Test"
    assert report["retestDueAt"].endswith("Z")
    assert len(report["evidenceSha256"]) == 64
    assert report["dataStatus"] == "insufficient_evidence"

    sort_pillar = report["pillars"]["sort"]
    assert sort_pillar["status"] == "attention"
    assert "stale-draft.bak" in sort_pillar["staleBackupOrTempFiles"]
    assert "notes-copy.md" in sort_pillar["staleBackupOrTempFiles"]

    # Deterministic evidenceSha256 on identical repo state
    out_json_2 = tmp_path / "out" / "audit-5s-2.json"
    proc2 = subprocess.run(
        [
            sys.executable,
            str(AUDIT_SCRIPT),
            "--repo-root",
            str(repo),
            "--owner",
            "DevOps-Test",
            "--retest-days",
            "14",
            "--output-json",
            str(out_json_2),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc2.returncode == 0
    report2 = json.loads(out_json_2.read_text(encoding="utf-8"))
    assert report2["evidenceSha256"] == report["evidenceSha256"]


def test_audit_5s_evidence_hash_ignores_the_clock(tmp_path: Path, monkeypatch) -> None:
    spec = importlib.util.spec_from_file_location("audit_5s_dryrun", AUDIT_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    repo = _make_sample_repo(tmp_path)
    t0 = dt.datetime(2026, 12, 4, 10, 0, 0, tzinfo=dt.timezone.utc)
    reports = []
    for instant in (t0, t0 + dt.timedelta(seconds=1), t0 + dt.timedelta(days=1)):
        monkeypatch.setattr(module, "_utc_now", lambda instant=instant: instant)
        reports.append(module.run_audit(repo, None, "DevOps-Test", 14))
    assert len({r["evidenceSha256"] for r in reports}) == 1
    assert len({r["retestDueAt"] for r in reports}) == 3
    assert len({r["pillars"]["sustain"]["retestDueAt"] for r in reports}) == 3


def test_audit_5s_dryrun_with_synthetic_snapshot_and_real_repo(tmp_path: Path) -> None:
    snapshot_path = tmp_path / "snapshot.json"
    snapshot_path.write_text(
        json.dumps(
            {
                "dataStatus": "synthetic",
                "sort": {"duplicateHouseholds": 0, "duplicatePartners": 1, "orphanRows": 0},
                "shine": {
                    "unclassifiedDocsCount": 3,
                    "totalDocsCount": 12,
                    "draftBacklogMaxAgeDays": 19,
                    "draftOverdueCount": 2,
                    "auditVerifyFirstBadId": None,
                    "infectedOrUnscannableFilesCount": 0,
                    "outboxPermanentFailuresCount": 0,
                },
                "sustain": {"legalHoldGuardActive": True, "legalHoldRegistryActive": True, "activeHoldCount": 1},
            }
        ),
        encoding="utf-8",
    )
    out_json = tmp_path / "repo-audit.json"
    out_md = tmp_path / "repo-audit.md"

    proc = subprocess.run(
        [
            sys.executable,
            str(AUDIT_SCRIPT),
            "--repo-root",
            str(ROOT),
            "--snapshot-json",
            str(snapshot_path),
            "--output-json",
            str(out_json),
            "--output-md",
            str(out_md),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    report = json.loads(out_json.read_text(encoding="utf-8"))
    assert report["deletedItemsCount"] == 0
    assert report["legalHoldGuardActive"] is True
    assert report["dataStatus"] == "synthetic"
    assert report["pillars"]["shine"]["unclassifiedDocsRatio"] == 0.25
    assert report["pillars"]["shine"]["draftBacklogMaxAgeDays"] == 19
    assert report["pillars"]["standardize"]["featureFlagsDefaultOff"] is True


def test_benchmark_staging_trace_pass(tmp_path: Path) -> None:
    latencies_1_to_100 = [float(i) for i in range(1, 101)]
    trace_file = tmp_path / "good-trace.json"
    trace_file.write_text(
        json.dumps(
            {
                "dataStatus": "synthetic",
                "profiles": {
                    "small_coop": {
                        "latenciesMs": latencies_1_to_100,
                        "totalRequests": 100,
                        "errorCount": 0,
                        "outboxLagSeconds": [0.5, 1.8, 1.2],
                    },
                    "medium_coop": {
                        "latenciesMs": [x * 2.0 for x in latencies_1_to_100],
                        "totalRequests": 100,
                        "errorCount": 1,
                        "outboxLagSeconds": 4.2,
                    },
                    "multi_pack_coop": {
                        "requests": [
                            {"latencyMs": float(i * 3), "statusCode": 200}
                            for i in range(1, 101)
                        ],
                        "outboxLagSeconds": 9.5,
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    out_json = tmp_path / "bench-pass.json"

    proc = subprocess.run(
        [
            sys.executable,
            str(BENCHMARK_SCRIPT),
            "--input-trace",
            str(trace_file),
            "--p95-threshold-ms",
            "350",
            "--error-rate-threshold",
            "0.02",
            "--outbox-lag-threshold-s",
            "15",
            "--output-json",
            str(out_json),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr

    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["targetClassification"] == "pilot_reference_target_not_sla"
    assert data["passed"] is True
    assert data["breaches"] == []

    small = data["profiles"]["small_coop"]
    assert small["p50Ms"] == 50.0
    assert small["p95Ms"] == 95.0
    assert small["p99Ms"] == 99.0
    assert small["errorRate"] == 0.0
    assert small["outboxLagSeconds"] == 1.8

    medium = data["profiles"]["medium_coop"]
    assert medium["p50Ms"] == 100.0
    assert medium["p95Ms"] == 190.0
    assert medium["p99Ms"] == 198.0
    assert medium["errorRate"] == 0.01
    assert medium["outboxLagSeconds"] == 4.2

    multi = data["profiles"]["multi_pack_coop"]
    assert multi["p95Ms"] == 285.0
    assert multi["outboxLagSeconds"] == 9.5


def test_benchmark_staging_trace_fails_threshold_breaches(tmp_path: Path) -> None:
    trace_file = tmp_path / "bad-trace.json"
    trace_file.write_text(
        json.dumps(
            {
                "dataStatus": "synthetic",
                "profiles": {
                    "small_coop": {
                        "latenciesMs": [10.0] * 18 + [600.0, 750.0],
                        "totalRequests": 20,
                        "errorCount": 2,
                        "outboxLagSeconds": 45.0,
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    out_json = tmp_path / "bench-fail.json"

    proc = subprocess.run(
        [
            sys.executable,
            str(BENCHMARK_SCRIPT),
            "--input-trace",
            str(trace_file),
            "--p95-threshold-ms",
            "500",
            "--error-rate-threshold",
            "0.05",
            "--outbox-lag-threshold-s",
            "30",
            "--output-json",
            str(out_json),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 1

    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["targetClassification"] == "pilot_reference_target_not_sla"
    assert data["passed"] is False

    breached_metrics = {b["metric"] for b in data["breaches"]}
    assert breached_metrics == {"p95Ms", "errorRate", "outboxLagSeconds"}


def test_benchmark_staging_live_base_url_read_only_get(tmp_path: Path) -> None:
    methods_seen: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            methods_seen.append("GET")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        out_json = tmp_path / "bench-live.json"
        proc = subprocess.run(
            [
                sys.executable,
                str(BENCHMARK_SCRIPT),
                "--base-url",
                f"http://127.0.0.1:{port}",
                "--profile",
                "small_coop",
                "--samples",
                "2",
                "--p95-threshold-ms",
                "2000",
                "--output-json",
                str(out_json),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        assert proc.returncode == 0, proc.stderr
        data = json.loads(out_json.read_text(encoding="utf-8"))
        assert data["targetClassification"] == "pilot_reference_target_not_sla"
        assert data["mode"] == "live_http_get"
        assert data["readOnlyHttp"] is True
        assert data["passed"] is True
        assert data["profiles"]["small_coop"]["sampleCount"] == 4
        assert data["profiles"]["small_coop"]["errorRate"] == 0.0
        assert methods_seen == ["GET", "GET", "GET", "GET"]
    finally:
        server.shutdown()
        server.server_close()

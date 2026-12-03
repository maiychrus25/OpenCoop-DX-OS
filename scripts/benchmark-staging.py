#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Staging benchmark & load-trace evaluator (WP25-02: PF-75, PO Item 16).

Supports:
  1. Reproducible load traces via --input-trace <json>
  2. Read-only live HTTP GET readiness/health sampling via --base-url <url>

Every output is tagged targetClassification = "pilot_reference_target_not_sla".
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

TARGET_CLASSIFICATION = "pilot_reference_target_not_sla"
TENANT_PROFILES = ("small_coop", "medium_coop", "multi_pack_coop")
VALID_DATA_STATUSES = {"real", "synthetic", "insufficient_evidence"}


def _utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def _detect_git_sha(repo_root: Path) -> str:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
    except OSError:
        pass
    return "unknown"


def compute_percentile(values: list[float], percentile: float) -> float | None:
    """Nearest-rank percentile for a non-empty list of numeric values."""
    if not values:
        return None
    ordered = sorted(float(v) for v in values)
    rank = max(1, math.ceil((percentile / 100.0) * len(ordered)))
    idx = min(len(ordered) - 1, rank - 1)
    return round(ordered[idx], 3)


def _is_request_error(req: dict[str, Any]) -> bool:
    if "ok" in req:
        return not bool(req["ok"])
    if "error" in req:
        return bool(req["error"])
    status = req.get("statusCode", req.get("status", 200))
    return int(status) >= 500 or int(status) == 0


def _normalize_trace_profiles(trace_data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    raw_profiles: dict[str, dict[str, Any]] = {}

    if isinstance(trace_data.get("profiles"), dict):
        for name, body in trace_data["profiles"].items():
            if not isinstance(body, dict):
                continue
            latencies = [float(x) for x in body.get("latenciesMs", [])]
            requests = body.get("requests", [])
            error_count = body.get("errorCount")
            total_requests = body.get("totalRequests")

            if isinstance(requests, list) and requests:
                latencies.extend(
                    float(r.get("latencyMs", r.get("durationMs", 0.0))) for r in requests
                )
                if error_count is None:
                    error_count = sum(1 for r in requests if _is_request_error(r))
                if total_requests is None:
                    total_requests = len(requests)
            else:
                if total_requests is None:
                    total_requests = len(latencies)
                if error_count is None:
                    error_count = 0

            raw_lag = body.get("outboxLagSeconds")
            lag_val: float | None = None
            if isinstance(raw_lag, list) and raw_lag:
                lag_val = round(max(float(x) for x in raw_lag), 3)
            elif isinstance(raw_lag, (int, float)):
                lag_val = round(float(raw_lag), 3)

            raw_profiles[str(name)] = {
                "latenciesMs": latencies,
                "totalRequests": int(total_requests),
                "errorCount": int(error_count),
                "outboxLagSeconds": lag_val,
            }

    elif isinstance(trace_data.get("samples", trace_data.get("requests")), list):
        items = trace_data.get("samples", trace_data.get("requests"))
        grouped: dict[str, list[dict[str, Any]]] = {}
        for item in items:
            if not isinstance(item, dict):
                continue
            prof = str(item.get("profile", "small_coop"))
            grouped.setdefault(prof, []).append(item)

        lag_by_profile = trace_data.get("outboxLagByProfile", {})
        for prof, rows in grouped.items():
            latencies = [float(r.get("latencyMs", r.get("durationMs", 0.0))) for r in rows]
            error_count = sum(1 for r in rows if _is_request_error(r))
            item_lags = [
                float(r["outboxLagSeconds"])
                for r in rows
                if isinstance(r.get("outboxLagSeconds"), (int, float))
            ]
            lag_val: float | None = None
            if item_lags:
                lag_val = round(max(item_lags), 3)
            elif isinstance(lag_by_profile, dict) and isinstance(lag_by_profile.get(prof), (int, float)):
                lag_val = round(float(lag_by_profile[prof]), 3)
            elif isinstance(trace_data.get("outboxLagSeconds"), (int, float)):
                lag_val = round(float(trace_data["outboxLagSeconds"]), 3)

            raw_profiles[prof] = {
                "latenciesMs": latencies,
                "totalRequests": len(rows),
                "errorCount": error_count,
                "outboxLagSeconds": lag_val,
            }

    return raw_profiles


def _sample_live_http(
    base_url: str,
    profile: str,
    samples: int,
    timeout_s: float,
    endpoints: list[str],
) -> dict[str, dict[str, Any]]:
    clean_base = base_url.rstrip("/")
    latencies: list[float] = []
    error_count = 0
    observed_lags: list[float] = []

    for _ in range(max(1, samples)):
        for ep in endpoints:
            path = ep if ep.startswith("/") else f"/{ep}"
            url = f"{clean_base}{path}"
            req = urllib.request.Request(url, method="GET")
            start = time.perf_counter()
            try:
                with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                    elapsed_ms = (time.perf_counter() - start) * 1000.0
                    latencies.append(elapsed_ms)
                    status = getattr(resp, "status", 200)
                    if int(status) >= 500:
                        error_count += 1
                    body_bytes = resp.read()
                    try:
                        parsed = json.loads(body_bytes.decode("utf-8"))
                        if isinstance(parsed, dict) and isinstance(parsed.get("outboxLagSeconds"), (int, float)):
                            observed_lags.append(float(parsed["outboxLagSeconds"]))
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        pass
            except urllib.error.HTTPError as err:
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                latencies.append(elapsed_ms)
                if int(err.code) >= 500:
                    error_count += 1
            except (urllib.error.URLError, TimeoutError, OSError):
                elapsed_ms = (time.perf_counter() - start) * 1000.0
                latencies.append(elapsed_ms)
                error_count += 1

    return {
        profile: {
            "latenciesMs": latencies,
            "totalRequests": len(latencies),
            "errorCount": error_count,
            "outboxLagSeconds": round(max(observed_lags), 3) if observed_lags else None,
        }
    }


def evaluate_profiles(
    raw_profiles: dict[str, dict[str, Any]],
    p95_threshold_ms: float,
    error_rate_threshold: float,
    outbox_lag_threshold_s: float,
) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]], bool]:
    evaluated: dict[str, dict[str, Any]] = {}
    all_breaches: list[dict[str, Any]] = []

    for prof_name, metrics in raw_profiles.items():
        latencies = metrics["latenciesMs"]
        total_requests = int(metrics["totalRequests"])
        error_count = int(metrics["errorCount"])
        outbox_lag = metrics.get("outboxLagSeconds")

        p50 = compute_percentile(latencies, 50.0)
        p95 = compute_percentile(latencies, 95.0)
        p99 = compute_percentile(latencies, 99.0)
        error_rate = round(error_count / total_requests, 6) if total_requests > 0 else 1.0

        prof_breaches: list[dict[str, Any]] = []
        if total_requests <= 0 or p95 is None:
            prof_breaches.append(
                {
                    "profile": prof_name,
                    "metric": "sampleCount",
                    "observed": total_requests,
                    "threshold": 1,
                    "reason": "no_samples",
                }
            )
        else:
            if p95 > p95_threshold_ms:
                prof_breaches.append(
                    {
                        "profile": prof_name,
                        "metric": "p95Ms",
                        "observed": p95,
                        "threshold": p95_threshold_ms,
                    }
                )
            if error_rate > error_rate_threshold:
                prof_breaches.append(
                    {
                        "profile": prof_name,
                        "metric": "errorRate",
                        "observed": error_rate,
                        "threshold": error_rate_threshold,
                    }
                )

        if outbox_lag is not None and float(outbox_lag) > outbox_lag_threshold_s:
            prof_breaches.append(
                {
                    "profile": prof_name,
                    "metric": "outboxLagSeconds",
                    "observed": float(outbox_lag),
                    "threshold": outbox_lag_threshold_s,
                }
            )

        prof_passed = len(prof_breaches) == 0
        all_breaches.extend(prof_breaches)
        evaluated[prof_name] = {
            "knownTenantProfile": prof_name in TENANT_PROFILES,
            "sampleCount": total_requests,
            "errorCount": error_count,
            "p50Ms": p50,
            "p95Ms": p95,
            "p99Ms": p99,
            "errorRate": error_rate,
            "outboxLagSeconds": outbox_lag,
            "outboxLagStatus": "measured" if outbox_lag is not None else "insufficient_evidence",
            "passed": prof_passed,
            "breaches": prof_breaches,
        }

    overall_passed = bool(evaluated) and len(all_breaches) == 0
    return evaluated, all_breaches, overall_passed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Staging benchmark evaluator (WP25-02; pilot_reference_target_not_sla)."
    )
    parser.add_argument("--input-trace", default=None, help="Path to JSON benchmark trace fixture.")
    parser.add_argument("--base-url", default=None, help="Base URL for read-only HTTP GET health/readiness sampling.")
    parser.add_argument(
        "--profile",
        default="small_coop",
        choices=TENANT_PROFILES,
        help="Tenant profile label when using --base-url.",
    )
    parser.add_argument("--samples", type=int, default=5, help="Number of GET sampling rounds for --base-url.")
    parser.add_argument("--timeout-s", type=float, default=5.0, help="HTTP GET timeout in seconds for --base-url.")
    parser.add_argument("--p95-threshold-ms", type=float, default=500.0, help="Max allowed p95 latency (ms).")
    parser.add_argument("--error-rate-threshold", type=float, default=0.01, help="Max allowed error rate (0..1).")
    parser.add_argument("--outbox-lag-threshold-s", type=float, default=30.0, help="Max allowed outbox lag (seconds).")
    parser.add_argument("--repo-root", default=".", help="Repository root for gitSha metadata.")
    parser.add_argument("--output-json", default=None, help="Optional path to write JSON benchmark report.")
    parser.add_argument(
        "--allow-fail-exit-zero",
        action="store_true",
        help="Write report and exit 0 even when threshold breaches occur.",
    )
    args = parser.parse_args(argv)

    if not args.input_trace and not args.base_url:
        print("Either --input-trace or --base-url must be provided.", file=sys.stderr)
        return 2

    repo_root = Path(args.repo_root).resolve()
    data_status = "synthetic"
    mode = "trace"

    if args.input_trace:
        trace_path = Path(args.input_trace)
        trace_data = json.loads(trace_path.read_text(encoding="utf-8"))
        raw_status = str(trace_data.get("dataStatus", "synthetic")).strip()
        data_status = raw_status if raw_status in VALID_DATA_STATUSES else "insufficient_evidence"
        raw_profiles = _normalize_trace_profiles(trace_data)
    else:
        mode = "live_http_get"
        raw_profiles = _sample_live_http(
            base_url=args.base_url,
            profile=args.profile,
            samples=args.samples,
            timeout_s=args.timeout_s,
            endpoints=["/api/health", "/api/ready"],
        )

    profiles, breaches, passed = evaluate_profiles(
        raw_profiles=raw_profiles,
        p95_threshold_ms=args.p95_threshold_ms,
        error_rate_threshold=args.error_rate_threshold,
        outbox_lag_threshold_s=args.outbox_lag_threshold_s,
    )
    if not profiles:
        data_status = "insufficient_evidence"
        passed = False

    report = {
        "schemaVersion": "1.0.0",
        "reportType": "wp25-02-staging-benchmark",
        "targetClassification": TARGET_CLASSIFICATION,
        "dataStatus": data_status,
        "mode": mode,
        "readOnlyHttp": mode == "live_http_get",
        "generatedAt": _utc_now_iso(),
        "gitSha": _detect_git_sha(repo_root),
        "thresholds": {
            "p95ThresholdMs": args.p95_threshold_ms,
            "errorRateThreshold": args.error_rate_threshold,
            "outboxLagThresholdSeconds": args.outbox_lag_threshold_s,
        },
        "supportedProfiles": list(TENANT_PROFILES),
        "profiles": profiles,
        "passed": passed,
        "breaches": breaches,
    }

    rendered = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if args.output_json:
        out_path = Path(args.output_json)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(rendered, encoding="utf-8")
    else:
        print(rendered, end="")

    if not passed and not args.allow_fail_exit_zero:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

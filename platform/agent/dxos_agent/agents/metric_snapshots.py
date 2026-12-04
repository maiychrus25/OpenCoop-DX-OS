# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The daily snapshot of the shadow metric registry (WP16-03): once a Vietnam day the web stores yesterday's figures.

The web does the work and decides what to store; this job only calls it, once a day, for the cooperative of its token. The route
answers 404 while the shadow switch (DXOS_METRIC_SHADOW) is off, and that is a quiet no-op here. The agent never reads a metric
and no agent has one as a goal.
"""
from datetime import datetime
import logging
from typing import Any

from ..client import CoreGatewayClient
from ..schedule import VN_TZ, DailySchedule

log = logging.getLogger("dxos_agent")

# What the figures are: the operator states it in DXOS_AGENT_METRIC_DATA_STATUS, one value for every cooperative this process serves; no default.
DATA_STATUSES = ("real", "synthetic", "insufficient_evidence")
_warned_day = None  # the Vietnam day of the last warning about a bad value


def run_metric_snapshots(gateway: CoreGatewayClient, schedule: DailySchedule, now: datetime, data_status: str) -> dict[str, Any] | None:
    """Ask the web for the daily snapshot; returns what it answered, or None when nothing was asked or the switch is off.

    A failure raises and the day is not recorded, so the next cycle retries (the route is idempotent: a second call adds nothing).
    """
    if not schedule.is_due(now):
        return None
    if not data_status.strip():
        log.debug("Metric snapshot not configured (DXOS_AGENT_METRIC_DATA_STATUS is empty)")
        return None
    if data_status not in DATA_STATUSES:
        # Nothing is guessed. One warning per Vietnam day for the whole process, not one per cooperative.
        global _warned_day
        today = now.astimezone(VN_TZ).date()
        if _warned_day != today:
            _warned_day = today
            log.warning("Metric snapshot skipped: DXOS_AGENT_METRIC_DATA_STATUS must be one of %s", ", ".join(DATA_STATUSES))
        return None
    result = gateway.post_metric_snapshots(data_status)
    schedule.record(now)  # also after a 404 (switch off): asked once a day, quietly
    if result is not None:
        log.info(
            "Metric snapshot: %s stored, %s already there, %s superseded, %s changed",
            result.get("inserted"),
            result.get("existing"),
            len(result.get("superseded") or []),
            len(result.get("changed") or []),
        )
        busy = [n for n in result.get("not_stored") or [] if n.get("reason") == "busy"]
        if busy:  # a lock wait ran out: nothing was written for these, and the next run repairs them
            log.info("Metric snapshot: %s figure(s) busy, retried on the next run", len(busy))
        if result.get("issues_filed"):  # a result of an older web has no such key: tolerated
            log.warning("Metric snapshot: %s data quality issue(s) filed for a manager to resolve", len(result["issues_filed"]))
        if result.get("changed"):
            log.warning("Metric snapshot: %s key(s) hold other figures than the ones just read (see the web log)", len(result["changed"]))
    return result

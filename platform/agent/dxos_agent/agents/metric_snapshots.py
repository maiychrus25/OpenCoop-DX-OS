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
from ..schedule import DailySchedule

log = logging.getLogger("dxos_agent")

# What the figures of this cooperative are: the operator states it in DXOS_AGENT_METRIC_DATA_STATUS; there is no default.
DATA_STATUSES = ("real", "synthetic", "insufficient_evidence")


def run_metric_snapshots(gateway: CoreGatewayClient, schedule: DailySchedule, now: datetime, data_status: str) -> dict[str, Any] | None:
    """Ask the web for the daily snapshot; returns what it answered, or None when nothing was asked or the switch is off.

    A failure raises and the day is not recorded, so the next cycle retries (the route is idempotent: a second call adds nothing).
    """
    if not schedule.is_due(now):
        return None
    if data_status not in DATA_STATUSES:
        # Nothing is guessed: without a stated data status the snapshot is not asked for. Once a day, so the log is not flooded.
        log.warning("Metric snapshot skipped: set DXOS_AGENT_METRIC_DATA_STATUS to one of %s", ", ".join(DATA_STATUSES))
        schedule.record(now)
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
        if result.get("changed"):
            log.warning("Metric snapshot: %s key(s) hold other figures than the ones just read (see the web log)", len(result["changed"]))
    return result

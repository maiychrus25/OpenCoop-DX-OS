# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The retry of workflow-core runs (WP12-02): every 5 minutes the web takes this cooperative's failed, limited and stalled runs again.

The web does the work and decides what is due; this job only calls it, for the cooperative of its token. The route answers 404 while
the switch (DXOS_WORKFLOW_RETRY) is off, and that is a quiet no-op here. Delivery stays at-least-once per notification step.
"""
from datetime import datetime

from ..client import CoreGatewayClient
from ..schedule import IntervalSchedule


def run_workflow_run_retry(gateway: CoreGatewayClient, schedule: IntervalSchedule, now: datetime) -> int:
    """Asks the web to retry the due runs; returns how many it picked (0 when it was not due or the switch is off)."""
    if not schedule.is_due(now):
        return 0
    res = gateway.retry_workflow_runs()
    schedule.record(now)  # a 404 (switch off) is a quiet answer, so it is recorded; a failure raises and is retried next cycle
    return int((res or {}).get("picked", 0))

# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Tests for the workflow run retry job (WP12-02)."""
from datetime import datetime, timedelta, timezone

from dxos_agent.agents.workflow_run_retry import run_workflow_run_retry
from dxos_agent.client import CoreGatewayClient, GatewayHTTPError
from dxos_agent.schedule import IntervalSchedule

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


class Gateway:
    def __init__(self, answer=None, error=None):
        self.calls, self.answer, self.error = 0, answer, error

    def retry_workflow_runs(self, limit=20):
        self.calls += 1
        if self.error:
            raise self.error
        return self.answer


def test_workflow_run_retry_schedule():
    schedule = IntervalSchedule(timedelta(minutes=5))
    gw = Gateway({"picked": 3, "results": []})
    assert run_workflow_run_retry(gw, schedule, NOW) == 3
    assert run_workflow_run_retry(gw, schedule, NOW + timedelta(minutes=4)) == 0  # not due
    assert run_workflow_run_retry(gw, schedule, NOW + timedelta(minutes=5)) == 3  # every 300 s
    assert gw.calls == 2
    off = Gateway(None)  # the client reads a 404 as None: the switch is off, and that is quiet
    assert run_workflow_run_retry(off, IntervalSchedule(timedelta(minutes=5)), NOW) == 0


def test_a_failed_call_is_not_recorded_so_the_next_cycle_retries():
    schedule = IntervalSchedule(timedelta(minutes=5))
    try:
        run_workflow_run_retry(Gateway(error=GatewayHTTPError("down", 500)), schedule, NOW)
    except GatewayHTTPError:
        pass
    assert schedule.last_run_at is None


def test_retry_workflow_runs_reads_404_as_off():
    client = CoreGatewayClient.__new__(CoreGatewayClient)

    def off(*a, **k):
        raise GatewayHTTPError("not found", 404)

    client._request_json = off
    assert client.retry_workflow_runs() is None
    client._request_json = lambda *a, **k: {"data": {"picked": 1, "results": []}}
    assert client.retry_workflow_runs() == {"picked": 1, "results": []}

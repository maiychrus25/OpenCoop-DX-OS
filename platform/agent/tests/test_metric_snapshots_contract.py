# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""WP16-04 C9: the daily metric snapshot job stays a tolerant old reader of the web's answer."""
import logging
from datetime import datetime, time, timezone

from dxos_agent.agents.metric_snapshots import run_metric_snapshots
from dxos_agent.schedule import DailySchedule

NOW = datetime(2026, 11, 30, 17, 30, tzinfo=timezone.utc)


class FakeGateway:
    def __init__(self, answer):
        self._answer = answer

    def post_metric_snapshots(self, data_status):
        return self._answer


def test_metric_snapshots_tolerates_unknown_result_keys(caplog):
    # A later web adds keys (a quarantine count, a nested object, a list of anything); the job reads only what it knows.
    answer = {
        "inserted": 3,
        "existing": 1,
        "superseded": [{"metric_id": "a", "scope_key": "period:P1", "previous_id": "x", "new_key": 1}],
        "changed": [],
        "not_stored": [{"metric_id": "b", "scope": "htx", "reason": "busy", "extra": {"deep": [1, 2]}}],
        "quarantined": 2,
        "dq": {"open": [{"id": "q1"}]},
        "future": None,
    }
    schedule = DailySchedule(time(0, 20))
    with caplog.at_level(logging.INFO, logger="dxos_agent"):
        result = run_metric_snapshots(FakeGateway(answer), schedule, NOW, "synthetic")

    assert result == answer  # handed back whole, nothing dropped
    assert "3 stored, 1 already there, 1 superseded, 0 changed" in caplog.text
    assert "1 figure(s) busy" in caplog.text
    assert schedule.last_day is not None  # the day was recorded


def test_metric_snapshots_tolerates_missing_known_keys():
    # An older or partial answer: a missing key is not an error either.
    schedule = DailySchedule(time(0, 20))
    assert run_metric_snapshots(FakeGateway({}), schedule, NOW, "synthetic") == {}
    assert schedule.last_day is not None

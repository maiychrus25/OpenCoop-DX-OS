# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The daily metric snapshot job: once a Vietnam day, quiet when the switch is off, retried after a failure."""
import io
import json
import logging
import urllib.error
from datetime import datetime, time, timedelta, timezone

from dxos_agent.agents import metric_snapshots
from dxos_agent.agents.metric_snapshots import run_metric_snapshots
from dxos_agent.client import CoreGatewayClient, GatewayHTTPError
from dxos_agent.schedule import DailySchedule

# 2026-12-01 00:30 in Vietnam; the schedule's time is 00:20.
NOW = datetime(2026, 11, 30, 17, 30, tzinfo=timezone.utc)
AT = time(0, 20)
RESULT = {"inserted": 9, "existing": 0, "superseded": [], "changed": [], "not_stored": []}


class FakeGateway:
    def __init__(self, answers):
        self._answers = list(answers)
        self.asked: list[str] = []

    def post_metric_snapshots(self, data_status):
        self.asked.append(data_status)
        answer = self._answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def test_asks_the_web_once_a_day_with_the_stated_data_status():
    gw = FakeGateway([RESULT])
    schedule = DailySchedule(AT)

    assert run_metric_snapshots(gw, schedule, NOW, "synthetic") == RESULT
    assert run_metric_snapshots(gw, schedule, NOW + timedelta(hours=1), "synthetic") is None  # same Vietnam day: not asked again
    assert gw.asked == ["synthetic"]
    gw._answers.append(RESULT)
    assert run_metric_snapshots(gw, schedule, NOW + timedelta(days=1), "synthetic") == RESULT  # the next day it is
    assert gw.asked == ["synthetic", "synthetic"]


def test_busy_figures_are_logged_apart_from_figure_mismatches(caplog):
    busy = {"metric_id": "a", "scope": "htx", "reason": "busy"}
    other = {"metric_id": "b", "scope_key": "htx", "stored_hash": "x", "new_hash": "y"}

    with caplog.at_level(logging.INFO, logger="dxos_agent"):
        run_metric_snapshots(FakeGateway([{**RESULT, "not_stored": [busy]}]), DailySchedule(AT), NOW, "real")
        assert [r.levelno for r in caplog.records if "busy" in r.getMessage()] == [logging.INFO]
        assert not [r for r in caplog.records if r.levelno >= logging.WARNING]
        caplog.clear()
        run_metric_snapshots(FakeGateway([{**RESULT, "not_stored": [busy], "changed": [other]}]), DailySchedule(AT), NOW, "real")
        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert len(warnings) == 1 and warnings[0].startswith("Metric snapshot: 1 key(s)")  # only the mismatch is counted


def test_a_switch_that_is_off_is_a_quiet_no_op_and_the_day_is_recorded():
    gw = FakeGateway([None])
    schedule = DailySchedule(AT)

    assert run_metric_snapshots(gw, schedule, NOW, "real") is None
    assert run_metric_snapshots(gw, schedule, NOW + timedelta(hours=2), "real") is None
    assert gw.asked == ["real"]  # the 404 did not make it ask again the same day


def test_an_empty_data_status_means_not_configured_and_is_quiet(caplog):
    gw = FakeGateway([RESULT])

    with caplog.at_level(logging.DEBUG, logger="dxos_agent"):
        assert run_metric_snapshots(gw, DailySchedule(AT), NOW, "") is None
        assert run_metric_snapshots(gw, DailySchedule(AT), NOW, "  ") is None
    assert gw.asked == []
    assert not [r for r in caplog.records if r.levelno >= logging.INFO]  # debug at most: no warning for an operator who did not opt in


def test_a_value_that_is_not_a_data_status_warns_once_a_day_for_the_process_not_per_cooperative(caplog):
    metric_snapshots._warned_day = None
    gw = FakeGateway([RESULT])

    with caplog.at_level(logging.WARNING, logger="dxos_agent"):
        for _cooperative in range(3):  # three cooperatives, each with its own schedule
            assert run_metric_snapshots(gw, DailySchedule(AT), NOW, "official") is None
        assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 1
        run_metric_snapshots(gw, DailySchedule(AT), NOW + timedelta(days=1), "REAL")  # the next Vietnam day warns again
        assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 2
    assert gw.asked == []


def test_a_failure_is_raised_and_not_recorded_so_the_next_cycle_retries():
    gw = FakeGateway([RuntimeError("web down"), RESULT])
    schedule = DailySchedule(AT)

    try:
        run_metric_snapshots(gw, schedule, NOW, "synthetic")
    except RuntimeError:
        pass
    else:
        raise AssertionError("the failure was swallowed")
    assert schedule.last_day is None
    assert run_metric_snapshots(gw, schedule, NOW + timedelta(minutes=1), "synthetic") == RESULT
    assert gw.asked == ["synthetic", "synthetic"]


def _client(status=None, reply=None, calls=None):
    def urlopen(req, timeout):
        del timeout
        if calls is not None:
            calls.append((req.get_method(), req.full_url, json.loads(req.data.decode("utf-8"))))
        if status is not None:
            raise urllib.error.HTTPError(req.full_url, status, "failed", {}, io.BytesIO(b'{"error": "x"}'))
        return io.BytesIO(json.dumps(reply).encode("utf-8"))

    return CoreGatewayClient("http://gateway", lambda: "token", urlopen_fn=urlopen)


def test_the_client_posts_the_data_status_and_reads_the_result():
    calls: list = []
    client = _client(reply={"data": RESULT}, calls=calls)

    assert client.post_metric_snapshots("real") == RESULT
    assert calls == [("POST", "http://gateway/api/internal/agent/metrics/snapshots", {"data_status": "real"})]


def test_the_client_treats_404_as_the_switch_being_off_and_raises_any_other_status():
    assert _client(status=404).post_metric_snapshots("real") is None
    for status in (403, 500):
        try:
            _client(status=status).post_metric_snapshots("real")
        except GatewayHTTPError as exc:
            assert exc.status_code == status
        else:
            raise AssertionError(f"status {status} was swallowed")


def test_extra_result_keys_are_tolerated_and_issues_are_logged(caplog):
    issue = {"rule_id": "DQ-VAL-06", "metric_id": "leaf.net_kg", "scope": "htx"}

    with caplog.at_level(logging.INFO, logger="dxos_agent"):
        assert run_metric_snapshots(FakeGateway([{**RESULT, "issues_filed": [issue], "future_key": 1}]), DailySchedule(AT), NOW, "real")["issues_filed"] == [issue]
        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert warnings == ["Metric snapshot: 1 data quality issue(s) filed for a manager to resolve"]
        caplog.clear()
        run_metric_snapshots(FakeGateway([RESULT]), DailySchedule(AT), NOW, "real")  # an older web: no key, no warning
        assert not [r for r in caplog.records if r.levelno >= logging.WARNING]

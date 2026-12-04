# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import functools

import pytest

from agent_registry_guard import refused_pairs

SUBMITTED: list[tuple[str, str]] = []
# (fake instance, run id) -> [starts, finishes]; the web finishes a run once, so a second finish would be a repeat it must ignore.
RUN_COUNTS: dict[tuple[int, str], list[int]] = {}


def _counting_start(original):
    @functools.wraps(original)
    def start_run(self, *args, **kwargs):
        run_id = original(self, *args, **kwargs)
        RUN_COUNTS.setdefault((id(self), str(run_id)), [0, 0])[0] += 1
        return run_id

    return start_run


def _counting_finish(original):
    @functools.wraps(original)
    def finish_run(self, *args, **kwargs):
        run_id = str(args[0] if args else kwargs.get("run_id"))
        if (id(self), run_id) in RUN_COUNTS:  # a run this fake started; others are not judged
            RUN_COUNTS[(id(self), run_id)][1] += 1
        return original(self, *args, **kwargs)

    return finish_run


def _recording(original):
    @functools.wraps(original)
    def submit_proposal(self, proposal, *args, **kwargs):
        SUBMITTED.append((str(proposal.get("agent")), str(proposal.get("kind"))))
        return original(self, proposal, *args, **kwargs)

    return submit_proposal


def pytest_collection_finish(session):
    """Wrap `submit_proposal` of every module-level fake gateway class the suite defines, so each (agent, kind) an agent
    submits in a test is seen. It cannot see a fake defined inside a test function, a MagicMock, or a call that goes
    through the real client to a running web (the shell smokes cover that)."""
    seen: set[type] = set()
    for item in session.items:
        for value in vars(item.module).values():
            if isinstance(value, type) and value not in seen and "submit_proposal" in vars(value):
                seen.add(value)
                value.submit_proposal = _recording(vars(value)["submit_proposal"])
            if isinstance(value, type) and "finish_run" in vars(value) and "start_run" in vars(value) and getattr(value.finish_run, "__wrapped__", None) is None:
                value.start_run = _counting_start(vars(value)["start_run"])
                value.finish_run = _counting_finish(vars(value)["finish_run"])


@pytest.fixture(autouse=True)
def _agent_proposals_stay_inside_the_registry():
    """Fails a test whose agent submitted a (agent, kind) pair the web registry would refuse with AGENT_KIND_NOT_ALLOWED."""
    SUBMITTED.clear()
    yield
    refused = refused_pairs(SUBMITTED)
    assert not refused, f"the agent registry would refuse {refused}: fix the agent or the registry seed"


@pytest.fixture(autouse=True)
def _each_run_is_finished_at_most_once():
    """Fails a test in which an agent finished a run more often than it started it (fake gateways defined at module level)."""
    RUN_COUNTS.clear()
    yield
    repeated = sorted(run_id for (_, run_id), (started, finished) in RUN_COUNTS.items() if finished > started)
    assert not repeated, f"each run is finished at most once; finished again: {repeated}"


@pytest.fixture(autouse=True)
def _external_llm_switch_on(monkeypatch):
    """The switch is off by default in production; the suites that exercise external providers need it on.
    A test of the default-off behaviour must `monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)` first
    (see test_external_llm_switch.py), or it runs with the switch on."""
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", "true")

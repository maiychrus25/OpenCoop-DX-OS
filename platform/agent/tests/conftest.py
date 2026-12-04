# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import functools

import pytest

from dxos_agent.providers.base import LLMProvider
from agent_registry_guard import refused_pairs
from run_finish_guard import FinishCounts

SUBMITTED: list[tuple[str, str]] = []
FINISHES = FinishCounts()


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
                value.start_run = FINISHES.wrap_start(vars(value)["start_run"])
                value.finish_run = FINISHES.wrap_finish(vars(value)["finish_run"])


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
    FINISHES.clear()
    yield
    repeated = FINISHES.repeated()
    assert not repeated, f"each run is finished at most once; finished again: {repeated}"


@pytest.fixture(autouse=True)
def _external_llm_switch_on(monkeypatch):
    """The switch is off by default in production; the suites that exercise external providers need it on.
    A test of the default-off behaviour must `monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)` first
    (see test_external_llm_switch.py), or it runs with the switch on."""
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", "true")


@pytest.fixture(autouse=True)
def _budget_preflight_open(monkeypatch):
    """Production wires a budget check into every external provider (`__main__._wire_preflight`) and a provider with none is denied.
    The older suites build bare external providers, so they get an open check by default; test_budget_preflight.py resets it to None
    (the production default) and sets its own."""
    monkeypatch.setattr(LLMProvider, "preflight", staticmethod(lambda: True))

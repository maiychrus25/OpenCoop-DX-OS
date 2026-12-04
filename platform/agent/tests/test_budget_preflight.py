# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The budget check before every paid call: it fails closed, is asked again for each call, and internal providers never ask it."""
import logging
from types import SimpleNamespace

import pytest

from dxos_agent import __main__ as agent_main
from dxos_agent.agents.journal_review import run_journal_review
from dxos_agent.providers import AnthropicProvider, LLMMessage, ProviderError
from dxos_agent.providers.base import LLMProvider, LLMResponse
from dxos_agent.settings import budget_preflight
from test_external_providers import NOW, _Gateway, _ollama_stand_in, _pending_entry

SCHEMA = {"type": "object", "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}
USER = [LLMMessage(role="user", content="hi")]


class _Wire:
    """A urlopen stand-in that counts the requests it is asked to send."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, req, timeout):
        del req, timeout
        self.calls += 1
        raise OSError("must not be reached")


class _Scripted(LLMProvider):
    """An external provider that never touches the network: it answers from a list and counts its generations."""

    name = "scripted"
    model = "m"
    external = True

    def __init__(self, answers) -> None:
        self.answers = list(answers)
        self.generated = 0

    def _generate(self, messages, schema):
        del messages, schema
        self.generated += 1
        return LLMResponse(raw_text=self.answers.pop(0))


class _Internal(_Scripted):
    name = "ollama"
    external = False


@pytest.fixture(autouse=True)
def _production_default(monkeypatch):
    """Back to the production default (no check wired) for this file only."""
    monkeypatch.setattr(LLMProvider, "preflight", None)


def test_external_call_refused_when_preflight_says_no(caplog):
    # Red when: complete_json sends the request although preflight answered False.
    wire = _Wire()
    provider = AnthropicProvider(api_key="k", default_model="m", urlopen_fn=wire, sleep_fn=lambda _: None)
    provider.preflight = lambda: False
    with caplog.at_level(logging.WARNING), pytest.raises(ProviderError, match="budget preflight denied"):
        provider.complete_json(USER, SCHEMA)
    assert wire.calls == 0
    assert "budget preflight denied" in caplog.text


def test_no_preflight_wired_denies_an_external_call():
    # Red when: an external provider with no budget check (the default) is let through.
    provider = _Scripted(['{"ok": true}'])
    with pytest.raises(ProviderError, match="budget preflight denied"):
        provider.complete_json(USER, SCHEMA)
    assert provider.generated == 0


@pytest.mark.parametrize("answer", [None, 0, "yes", [], {"ok": True}])
def test_only_an_explicit_true_allows_a_call(answer):
    # Red when: any truthy or missing answer is read as "allowed".
    provider = _Scripted(['{"ok": true}'])
    provider.preflight = lambda: answer
    with pytest.raises(ProviderError, match="budget preflight denied"):
        provider.complete_json(USER, SCHEMA)
    assert provider.generated == 0


def test_preflight_error_is_fail_closed_and_falls_back_to_ollama():
    # Red when: an exception in the check lets the paid call through or fails the run instead of falling back to the internal model.
    def boom() -> bool:
        raise TimeoutError("settings unavailable")

    wire = _Wire()
    primary = AnthropicProvider(api_key="k", default_model="claude-haiku-5-5", urlopen_fn=wire, sleep_fn=lambda _: None)
    primary.preflight = boom
    gateway = _Gateway([_pending_entry("e1", product_name="")])

    outcome = run_journal_review(gateway, primary, now=NOW, fallback=_ollama_stand_in())

    assert wire.calls == 0
    assert outcome.used_llm is True
    assert gateway.runs_finished[-1]["provider"] == "ollama"


def test_internal_provider_never_calls_preflight():
    # Red when: complete_json asks the budget before an internal (Ollama) call, so a spent budget would stop the local model too.
    def must_not_run() -> bool:
        raise AssertionError("an internal provider must not ask the budget")

    provider = _Internal(['{"ok": true}'])
    provider.preflight = must_not_run
    assert provider.complete_json(USER, SCHEMA).data == {"ok": True}
    assert provider.generated == 1


def test_a_yes_is_never_remembered_for_the_next_call():
    # Red when: the first "yes" is cached, so a budget spent between two calls still lets the second one out.
    answers = iter([True, False])
    provider = _Scripted(['{"ok": true}', '{"ok": true}'])
    provider.preflight = lambda: next(answers)
    assert provider.complete_json(USER, SCHEMA).data == {"ok": True}
    with pytest.raises(ProviderError, match="budget preflight denied"):
        provider.complete_json(USER, SCHEMA)
    assert provider.generated == 1


def test_the_schema_retry_is_a_second_paid_call_and_asks_again():
    # Red when: only the first generation of complete_json is checked and the retry goes out on the old "yes".
    asked: list[int] = []
    answers = iter([True, False])

    def preflight() -> bool:
        asked.append(1)
        return next(answers)

    provider = _Scripted(['not json', '{"ok": true}'])
    provider.preflight = preflight
    with pytest.raises(ProviderError, match="budget preflight denied"):
        provider.complete_json(USER, SCHEMA)
    assert len(asked) == 2 and provider.generated == 1


# The three bodies GET /api/internal/agent/settings sends (taken from agent-settings-routes.test.ts):
# no limit set -> `monthly_limit_usd: null, exhausted: false`; exhausted -> `monthly_limit_usd: 10, exhausted: true`;
# unknown_error -> the web maps it to `exhausted: true` with the limit (the same body as exhausted), and a budget read that fails
# makes the route answer 500, which the client raises.
NO_LIMIT = {"budget": {"monthly_limit_usd": None, "spent_usd": 0, "month": "2026-11", "exhausted": False}}
EXHAUSTED = {"budget": {"monthly_limit_usd": 10, "spent_usd": 10, "month": "2026-11", "exhausted": True}}
UNKNOWN_ERROR = {"budget": {"monthly_limit_usd": 10, "spent_usd": 0, "month": "2026-11", "exhausted": True}}


def _gateway(body=None, error: Exception | None = None):
    def get_settings():
        if error is not None:
            raise error
        return body

    return SimpleNamespace(get_settings=get_settings)


@pytest.mark.parametrize(
    "body, error, allowed",
    [
        (NO_LIMIT, None, True),
        (EXHAUSTED, None, False),
        (UNKNOWN_ERROR, None, False),
        # unknown_error with no limit in the body: the old formula (exhausted and has a limit) would let this through.
        ({"budget": {"monthly_limit_usd": None, "exhausted": True}}, None, False),
        ({}, None, False),
        ({"budget": {}}, None, False),
        (None, RuntimeError("HTTP 500"), False),
    ],
)
def test_settings_body_to_paid_call(body, error, allowed):
    # Red when: the check allows an exhausted or unreadable budget, with or without a limit, or blocks a cooperative that has no limit.
    assert budget_preflight(_gateway(body, error))() is allowed


def test_the_check_reads_the_settings_again_for_every_call():
    # Red when: the settings are read once and kept, so a budget that ran out during a long run is never seen.
    bodies = iter([NO_LIMIT, EXHAUSTED])
    check = budget_preflight(SimpleNamespace(get_settings=lambda: next(bodies)))
    assert check() is True
    assert check() is False


def test_every_external_provider_of_a_runtime_is_wired_and_the_internal_one_is_not():
    # Red when: _wire_preflight misses a provider (a paid call with no check is denied, so the cooperative silently loses the model) or wires Ollama.
    external = _Scripted([])
    internal = _Internal([])
    runtime = SimpleNamespace(gateway=_gateway(NO_LIMIT), providers={"ollama": internal, "scripted": external})
    agent_main._wire_preflight(runtime)
    assert external.preflight() is True
    assert internal.preflight is None

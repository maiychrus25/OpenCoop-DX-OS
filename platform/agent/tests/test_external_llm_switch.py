# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""DXOS_EXTERNAL_LLM off (the default): no request leaves for an external provider, whatever the cooperative configured."""
import logging
from types import SimpleNamespace

import pytest

from dxos_agent import __main__ as agent_main
from dxos_agent.config import Config
from dxos_agent.providers import AnthropicProvider, LLMMessage, OpenAIProvider, ProviderError
from dxos_agent.settings import OLLAMA, AgentChoice, AgentSettings, choose_providers

SCHEMA = {"type": "object", "required": ["ok"], "properties": {"ok": {"type": "boolean"}}}


class Recorder:
    """A urlopen stand-in that counts the requests it is asked to send."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, req, timeout):
        del req, timeout
        self.calls += 1
        raise OSError("must not be reached")


@pytest.mark.parametrize("make", [
    lambda urlopen: AnthropicProvider(api_key="k", default_model="m", urlopen_fn=urlopen, sleep_fn=lambda _: None),
    lambda urlopen: OpenAIProvider(api_key="k", default_model="m", urlopen_fn=urlopen, sleep_fn=lambda _: None),
])
def test_an_external_provider_refuses_to_send_while_the_switch_is_off(monkeypatch, caplog, make):
    monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)
    urlopen = Recorder()
    with caplog.at_level(logging.WARNING), pytest.raises(ProviderError, match="DXOS_EXTERNAL_LLM"):
        make(urlopen).complete_json([LLMMessage(role="user", content="hi")], SCHEMA)
    assert urlopen.calls == 0
    assert "DXOS_EXTERNAL_LLM" in caplog.text


@pytest.mark.parametrize("value", ["", "false", "0", "yes", "1", "TRUE", "True", " true", "true "])
def test_only_true_turns_the_switch_on(monkeypatch, value):
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", value)
    urlopen = Recorder()
    with pytest.raises(ProviderError, match="DXOS_EXTERNAL_LLM"):
        AnthropicProvider(api_key="k", default_model="m", urlopen_fn=urlopen).complete_json([], SCHEMA)
    assert urlopen.calls == 0


def test_the_agent_builds_no_external_provider_while_the_switch_is_off_so_the_internal_model_answers(monkeypatch, caplog):
    monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)
    cfg = Config(interval_seconds=30, heartbeat_path="/tmp/x", anthropic_api_key="sk", openai_api_key="sk2", openai_model="m")
    with caplog.at_level(logging.WARNING):
        providers = agent_main._build_providers(cfg, SimpleNamespace(get_token=lambda: "t"))
    assert list(providers) == [OLLAMA]
    assert "DXOS_EXTERNAL_LLM is off" in caplog.text
    settings = AgentSettings(agents={"journal-review": AgentChoice("anthropic", "claude-haiku-5-5")})
    primary, fallback = choose_providers(settings, "journal-review", providers, default_provider="anthropic")
    assert primary is providers[OLLAMA] and fallback is None


def test_the_switch_on_builds_the_configured_external_providers(monkeypatch):
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", "true")
    cfg = Config(interval_seconds=30, heartbeat_path="/tmp/x", anthropic_api_key="sk")
    assert list(agent_main._build_providers(cfg, SimpleNamespace(get_token=lambda: "t"))) == [OLLAMA, "anthropic"]


def test_only_the_exact_word_true_is_on(monkeypatch):
    from dxos_agent.providers.base import external_llm_enabled

    monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)
    assert external_llm_enabled() is False  # unset
    for value, expected in [("", False), ("0", False), ("false", False), ("TRUE", False), ("1", False), ("true", True)]:
        monkeypatch.setenv("DXOS_EXTERNAL_LLM", value)
        assert external_llm_enabled() is expected, value

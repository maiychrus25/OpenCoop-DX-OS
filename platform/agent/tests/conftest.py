# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import pytest


@pytest.fixture(autouse=True)
def _external_llm_switch_on(monkeypatch):
    """The switch is off by default in production; the suites that exercise external providers need it on.
    A test of the default-off behaviour must `monkeypatch.delenv("DXOS_EXTERNAL_LLM", raising=False)` first
    (see test_external_llm_switch.py), or it runs with the switch on."""
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", "true")

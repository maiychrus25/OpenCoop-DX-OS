# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import pytest


@pytest.fixture(autouse=True)
def _external_llm_switch_on(monkeypatch):
    """The switch is off by default in production; the suites that exercise external providers need it on.
    The tests of the switch itself delete it (test_external_llm_switch.py)."""
    monkeypatch.setenv("DXOS_EXTERNAL_LLM", "true")

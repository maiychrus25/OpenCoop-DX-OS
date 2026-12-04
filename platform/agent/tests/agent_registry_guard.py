# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The agent registry seed (apps/web/src/domain/agent/agent-registry.json) read from the agent suite.

The web refuses an agent proposal whose kind is outside the agent's profile (AGENT_KIND_NOT_ALLOWED). This module lets the
suite fail first: conftest.py records every (agent, kind) a fake gateway receives through `submit_proposal` and fails the
test when the registry would refuse the pair. There is no second copy of the seed: the JSON is the one source.
"""
from __future__ import annotations

import json
from pathlib import Path

REGISTRY_PATH = Path(__file__).resolve().parents[3] / "apps" / "web" / "src" / "domain" / "agent" / "agent-registry.json"


def _registry() -> dict:
    return json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))


def registered_agents() -> set[str]:
    return {item["agent"] for item in _registry()["agents"]}


def pair_allowed(agent: str, kind: str) -> bool:
    """Mirrors `mayPropose`: an exact kind of the agent's profile, or `app.<id>.` for the agent `app:<id>`."""
    if agent.startswith("app:"):
        return kind.startswith(f"app.{agent[4:]}.")
    for item in _registry()["agents"]:
        if item["agent"] == agent:
            return kind in item["allowedKinds"]
    return False


def refused_pairs(pairs) -> list[tuple[str, str]]:
    return sorted({(agent, kind) for agent, kind in pairs if not pair_allowed(agent, kind)})

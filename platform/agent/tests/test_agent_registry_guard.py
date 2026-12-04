# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import re
from pathlib import Path

from agent_registry_guard import pair_allowed, refused_pairs, registered_agents

AGENTS_DIR = Path(__file__).resolve().parents[1] / "dxos_agent" / "agents"


class _Probe:
    def submit_proposal(self, proposal):
        return {"deduped": False}


def test_the_pair_check_follows_the_registry():
    assert pair_allowed("bulletin", "bulletin.publish")
    assert pair_allowed("app:a", "app.a.restock")
    assert refused_pairs([("bulletin", "miniapp.install"), ("app:a", "app.b.x"), ("app:a", "app.ab.x"), ("nobody", "journal.approve")]) == [
        ("app:a", "app.ab.x"),
        ("app:a", "app.b.x"),
        ("bulletin", "miniapp.install"),
        ("nobody", "journal.approve"),
    ]


def test_every_agent_that_records_runs_has_a_registry_profile():
    names = []
    for path in sorted(AGENTS_DIR.glob("*.py")):
        source = path.read_text(encoding="utf-8")
        found = re.search(r'^AGENT_NAME = "([^"]+)"', source, re.M)
        if found and ("start_run(" in source or "submit_rule_run(" in source):
            names.append(found.group(1))
    assert len(names) >= 10
    assert set(names) <= registered_agents()


def test_the_recorder_wraps_fake_gateways_of_the_suite():
    # conftest wraps module-level fakes at collection; without it a refused pair would pass unseen.
    assert hasattr(_Probe.submit_proposal, "__wrapped__")

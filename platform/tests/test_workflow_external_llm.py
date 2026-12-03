# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The bulletin workflow calls no host outside the platform while DXOS_EXTERNAL_LLM is off (the default)."""
import json
import re
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[2] / "workflows" / "bulletin-synthesis.json"
URL_RULE = re.compile(r"^=\{\{ \$env\.DXOS_EXTERNAL_LLM === 'true' \? '(https://[^']+)' : '(http://[^'/]+(?::\d+)?/[^']*)' \}\}$")
SWITCH_ON = "$env.DXOS_EXTERNAL_LLM === 'true'"
INTERNAL_HOSTS = {"ollama"}


def _nodes():
    return json.loads(WORKFLOW.read_text(encoding="utf-8"))["nodes"]


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)


def test_the_llm_request_goes_to_the_internal_model_unless_the_switch_is_on():
    requests = [n for n in _nodes() if n["type"] == "n8n-nodes-base.httpRequest"]
    assert [n["name"] for n in requests] == ["Ask Ollama"]
    match = URL_RULE.match(requests[0]["parameters"]["url"])
    assert match, "the url must be a switch expression with an internal else branch"
    assert match.group(2).split("/")[2].split(":")[0] in INTERNAL_HOSTS  # the branch taken with the switch off


def test_the_provider_key_is_attached_only_when_the_switch_is_on():
    node = next(n for n in _nodes() if n["name"] == "Ask Ollama")
    (header,) = node["parameters"]["headerParameters"]["parameters"]
    assert header["name"] == "Authorization"
    assert header["value"].startswith("={{ " + SWITCH_ON + " ?") and header["value"].endswith(": '' }}")


def test_no_other_node_names_an_http_host():
    for node in _nodes():
        if node["name"] == "Ask Ollama":
            continue
        assert not [s for s in _strings(node["parameters"]) if re.search(r"https?://", s)], node["name"]

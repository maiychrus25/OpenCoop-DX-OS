# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""scripts/ci-change-scope.sh and the jobs it gates in ci.yml: light pull requests skip only the stack smokes."""
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
HEAVY = {"smoke-test-docker", "platform-smoke", "browser-core", "browser-store", "apps-smoke", "builder-smoke", "db-integration", "sector-acceptance", "wave6-layout-screens"}


def scope(*paths):
    out = subprocess.run(["bash", str(ROOT / "scripts" / "ci-change-scope.sh")], input="\n".join(paths) + "\n",
                         capture_output=True, text=True, check=True).stdout.strip()
    return out


@pytest.mark.parametrize("paths", [
    ("workflows/officer-reminder.json", "apps/web/__tests__/workflows/officer-reminder.test.ts"),
    ("docs/miniapps.md", "README.md", "CHANGELOG.md", "site/index.html"),
    ("miniapps/tea-shop/README.md", "LICENSES/MIT.txt", "REUSE.toml"),
])
def test_light_changes_skip_the_stack(paths):
    assert scope(*paths) == "stack=false"


@pytest.mark.parametrize("paths", [
    ("apps/web/src/app/page.tsx",),
    ("docs/miniapps.md", "platform/tests/smoke-apps.sh"),
    ("apps/web/tests/e2e/story/tea-a3.spec.ts",),
    ("docs/templates/para-tea-cooperative/3-resources/x.md",),
    (".github/workflows/ci.yml",),
    ("apps/web/src/__tests__/db/database-layout-postgres.integration.test.ts",),  # the db-integration job runs it
    ("scripts/db-integration.sh",),
    (),
])
def test_anything_else_runs_the_stack(paths):
    assert scope(*paths) == "stack=true"


def test_only_the_stack_jobs_wait_for_the_scope():
    jobs = yaml.safe_load((ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))["jobs"]
    gated = {name for name, job in jobs.items() if job.get("if") == "needs.changes.outputs.stack == 'true'"}
    assert gated == HEAVY
    for name in HEAVY:
        assert "changes" in jobs[name]["needs"]
    run = jobs["changes"]["steps"][-1]["run"]
    assert 'if [ "$EVENT" != "pull_request" ]; then echo "stack=true"' in run  # push and release run everything


def scope_step(event, ref, fast):
    """Runs the Change Scope step of ci.yml as the runner would, without a diff (the fast-mode and non-pull-request branches exit before it)."""
    run = yaml.safe_load((ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))["jobs"]["changes"]["steps"][-1]["run"]
    env = {"PATH": "/usr/bin:/bin", "EVENT": event, "GITHUB_REF": ref, "FAST": fast, "GITHUB_OUTPUT": "/dev/null", "BASE": "", "HEAD": ""}
    return subprocess.run(["bash", "-ec", run], env=env, capture_output=True, text=True, check=True, cwd=ROOT).stdout.strip()


@pytest.mark.parametrize("event,ref", [
    ("pull_request", "refs/pull/1/merge"),
    ("push", "refs/heads/integrate/core-1.46.0"),
])
def test_fast_mode_skips_the_stack_for_a_pull_request_and_a_side_branch(event, ref):
    assert scope_step(event, ref, "1") == "stack=false"


@pytest.mark.parametrize("event,ref,fast", [
    ("push", "refs/heads/main", "1"),           # the merge result always gets the full gate
    ("push", "refs/tags/v1.46.1", "1"),         # release.yml calls ci.yml on a tag
    ("workflow_dispatch", "refs/heads/feat/x", "1"),  # the full gate on demand
    ("push", "refs/heads/main", ""),
    ("push", "refs/heads/integrate/core-1.46.0", ""),  # fast mode off: as before
    ("workflow_dispatch", "refs/heads/feat/x", "0"),
])
def test_main_a_tag_and_a_manual_run_keep_the_full_gate(event, ref, fast):
    assert scope_step(event, ref, fast) == "stack=true"


def test_a_new_push_cancels_only_the_run_of_the_same_pull_request():
    wf = yaml.safe_load((ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))
    assert wf["concurrency"] == {
        "group": "ci-gate-${{ github.event_name == 'pull_request' && github.event.pull_request.number || github.run_id }}",
        "cancel-in-progress": True,
    }
    assert "workflow_dispatch" in wf[True]  # PyYAML reads the key `on` as True

# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""scripts/release-manifest.sh against a stub docker: required keys, types, the flag allowlist and the secret rule.

No Docker is needed: a fake `docker` on PATH answers `compose config`, `compose ps`, `compose exec ... psql`, `inspect` and `image inspect`.
"""
import json
import os
import re
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "release-manifest.sh"
SERVICES = ["web", "disease-api", "postgres", "dxos-scanner", "migrate", "dxos-ingest", "dxos-agent", "dxos-telegram", "dxos-zalo", "dxos-outbox"]
FLAG_NAMES = {
    "DXOS_LABS", "DXOS_AGENT_PROVIDER", "DXOS_EXTERNAL_LLM", "DXOS_APP_PUBLIC_LIMIT", "DXOS_DEMO_REALM", "DXOS_ALLOW_DEMO_DATA",
    "DXOS_MQTT_REQUIRE_STRONG", "DXOS_S3_REQUIRE_STRONG", "DXOS_DOC_CLASSIFICATION", "DXOS_DOC_LIFECYCLE", "DXOS_HPDI_ASSESSMENT", "DXOS_MONEY_STEP_UP", "DXOS_REJECTION_AUDIT",
    "DXOS_TWO_PERSON_MONEY", "DXOS_EMERGENCY_SELF_APPROVAL", "DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND",
    "DXOS_DEMO_SELF_APPROVAL", "DXOS_STAFF_TASK_HANDOVER", "DXOS_WORKFLOW_RETRY", "DXOS_WORKFLOW_RUNS", "DXOS_CARE_TICKETS",
    "DXOS_QUICK_NOTES", "DXOS_DX_JOURNEY", "DXOS_ACTION_HUB",
    "DXOS_ANOMALY_DRILLDOWN", "DXOS_WORKSPACE_DEMO", "DXOS_DEPLOYMENT", "DXOS_WORKSPACE_ENTITY_SEARCH", "DXOS_SOP_LINK",
}
CANARY = "canary-secret-value-9f3a"
BASE = ("--environment", "ci-release-acceptance", "--version", "1.46.0", "--commit", "a" * 40)

# The stub reads canned answers from files in $STUB_DIR; a file that is absent makes that call fail like a stack that is down.
STUB = r"""#!/usr/bin/env bash
d="$STUB_DIR"
case "$1" in
  compose)
    case " $* " in
      *" config "*) cat "$d/config.json" || exit 1 ;;
      *" ps "*) svc="${@: -1}"; [ -f "$d/cid-$svc" ] && cat "$d/cid-$svc"; exit 0 ;;
      *" exec "*)
        case "$*" in
          *_prisma_migrations*) cat "$d/migrations.txt" || exit 1 ;;
          *installed_apps*) cat "$d/apps.txt" || exit 1 ;;
        esac ;;
    esac ;;
  inspect)
    case "$*" in
      *Config.Env*) cat "$d/container-env-${@: -1}" || exit 1 ;;
      *) cat "$d/container-image-${@: -1}" || exit 1 ;;
    esac ;;
  image) t="${@: -1}"; [ -f "$d/image-$t" ] || exit 1; cat "$d/image-$t" ;;
esac
"""


def compose_config():
    services = {s: {"image": f"local/opentea-{s}:1.46.0", "environment": {"DXOS_INTERNAL_GATEWAY_SECRET": CANARY, "AUTH_SECRET": CANARY}} for s in SERVICES}
    services["web"]["environment"].update({"DXOS_LABS": "1", "DXOS_AGENT_PROVIDER": "ollama", "DXOS_APP_PUBLIC_LIMIT": "10", "DXOS_DOC_CLASSIFICATION": "", "DXOS_DOC_LIFECYCLE": "", "DXOS_HPDI_ASSESSMENT": "", "DXOS_MONEY_STEP_UP": "", "DXOS_REJECTION_AUDIT": ""})
    services["dxos-agent"]["environment"].update({"DXOS_LABS": "1", "DXOS_AGENT_PROVIDER": "ollama", "ANTHROPIC_API_KEY": CANARY})
    services["keycloak"] = {"environment": {"KEYCLOAK_ADMIN_PASSWORD": CANARY}}
    services["dxos-cli"] = {"environment": {"DXOS_ALLOW_DEMO_DATA": "0"}}
    services["mosquitto"] = {"environment": {"DXOS_MQTT_REQUIRE_STRONG": "1"}}
    services["seaweedfs"] = {"environment": {"DXOS_S3_REQUIRE_STRONG": "1"}}
    return {"services": services}


def container_env(service):
    """Config.Env of a stub container: the flags as the container really runs them (differs from the compose config on purpose)."""
    env = ["PATH=/usr/bin", f"AUTH_SECRET={CANARY}", f"OUTSIDE_ALLOWLIST_TOKEN={CANARY}"]
    if service == "web":
        env += ["DXOS_LABS=true", "DXOS_AGENT_PROVIDER=ollama", "DXOS_APP_PUBLIC_LIMIT=300=x", "DXOS_EXTERNAL_LLM=true", "DXOS_DOC_CLASSIFICATION=1", "DXOS_DOC_LIFECYCLE=0", "DXOS_MONEY_STEP_UP=1"]
    if service == "dxos-agent":
        env += ["DXOS_LABS=", "DXOS_AGENT_PROVIDER=openai", "DXOS_EXTERNAL_LLM="]
    return env


@pytest.fixture
def stack(tmp_path):
    """A stub docker: every service but migrate has a container (migrate is a run --rm one-shot). Returns (run, stub dir)."""
    bindir = tmp_path / "bin"
    bindir.mkdir()
    (bindir / "docker").write_text(STUB)
    (bindir / "docker").chmod(0o755)
    d = tmp_path / "stub"
    (d / "image-local").mkdir(parents=True)
    (d / "config.json").write_text(json.dumps(compose_config()))
    (d / "migrations.txt").write_text("20261202090000_w2_core_outbox\t57\n")
    (d / "apps.txt").write_text("hello\t0.1.0\nvitality\t0.3.2\n")
    for s in SERVICES:
        if s != "migrate":
            (d / f"cid-{s}").write_text(f"cid{s}\n")
            (d / f"container-image-cid{s}").write_text(f"sha256:id{s} local/opentea-{s}:1.46.0\n")
            (d / f"container-env-cid{s}").write_text(json.dumps(container_env(s)))
            # an image made by docker build or docker load has no RepoDigests; the pulled postgres image has one
            digests = '["ghcr.io/x/opentea-postgres@sha256:abc"]' if s == "postgres" else "[]"
            (d / f"image-sha256:id{s}").write_text(f"sha256:id{s} {digests}\n")
    (d / "cid-keycloak").write_text("cidkeycloak\n")  # running, without DXOS_DEMO_REALM; dxos-cli, mosquitto, seaweedfs have no container
    (d / "container-env-cidkeycloak").write_text(json.dumps(container_env("keycloak")))
    (d / "image-local" / "opentea-migrate:1.46.0").write_text("sha256:idmigrate []\n")

    def run(*extra, env=None, base=BASE):
        e = {"PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}", "STUB_DIR": str(d), "AUTH_SECRET": CANARY, "DXOS_EVIDENCE_SIGNING_KEY": CANARY}
        e.update(env or {})
        return subprocess.run(["bash", str(SCRIPT), *base, *extra], capture_output=True, text=True, env=e)

    return run, d


def manifest(result):
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_script_is_executable_bash_with_strict_mode():
    text = SCRIPT.read_text(encoding="utf-8")
    assert text.startswith("#!/usr/bin/env bash\n")
    assert "set -euo pipefail" in text
    assert os.access(SCRIPT, os.X_OK)


def test_required_keys_and_types(stack):
    run, _ = stack
    m = manifest(run("--tag", "v1.46.0", "--ui-repo", "maiychrus25/OpenCoop-UI-Workspace", "--ui-commit", "b" * 40))
    assert set(m) == {"manifest_version", "generated_at", "environment", "core", "ui", "images", "schema", "plugins", "flags"}
    assert m["manifest_version"] == 1
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", m["generated_at"])
    assert m["environment"] == "ci-release-acceptance"
    assert m["core"] == {"version": "1.46.0", "commit": "a" * 40, "tag": "v1.46.0"}
    assert m["ui"] == {"repo": "maiychrus25/OpenCoop-UI-Workspace", "commit": "b" * 40}
    assert [i["service"] for i in m["images"]] == SERVICES
    for i in m["images"]:
        assert set(i) == {"service", "image", "id", "repo_digest", "source"}
        assert i["image"].startswith("local/opentea-") and i["id"].startswith("sha256:")
    assert m["schema"] == {"latest_migration": "20261202090000_w2_core_outbox", "applied_count": 57}
    assert m["plugins"] == [{"id": "hello", "version": "0.1.0"}, {"id": "vitality", "version": "0.3.2"}]
    assert all(set(f) == {"service", "name", "value", "source"} and isinstance(f["value"], str) for f in m["flags"])


def test_tag_and_ui_are_null_when_not_given(stack):
    run, _ = stack
    m = manifest(run())
    assert m["core"]["tag"] is None
    assert m["ui"] is None


def test_loaded_image_has_no_repo_digest_pulled_image_has_one(stack):
    run, _ = stack
    by_service = {i["service"]: i for i in manifest(run())["images"]}
    assert by_service["web"]["repo_digest"] is None
    assert by_service["postgres"]["repo_digest"] == "ghcr.io/x/opentea-postgres@sha256:abc"


def test_service_without_container_uses_the_image_reference(stack):
    run, _ = stack
    migrate = next(i for i in manifest(run())["images"] if i["service"] == "migrate")
    assert migrate["id"] == "sha256:idmigrate"


def test_service_without_container_or_image_has_nulls_and_a_warning(stack):
    run, d = stack
    (d / "image-local" / "opentea-migrate:1.46.0").unlink()
    r = run()
    migrate = next(i for i in manifest(r)["images"] if i["service"] == "migrate")
    assert migrate["id"] is None and migrate["repo_digest"] is None
    assert "migrate" in r.stderr


def flag(m, service, name):
    return next(f for f in m["flags"] if f["service"] == service and f["name"] == name)


def test_image_source_is_container_or_image_ref(stack):
    run, _ = stack
    by_service = {i["service"]: i for i in manifest(run())["images"]}
    assert by_service["web"]["source"] == "container"
    assert by_service["migrate"]["source"] == "image-ref"


def test_flags_come_from_the_running_container_not_the_compose_config(stack):
    run, _ = stack
    m = manifest(run())
    assert {(f["service"], f["name"]) for f in m["flags"]} == {
        ("web", "DXOS_LABS"), ("dxos-agent", "DXOS_LABS"), ("web", "DXOS_AGENT_PROVIDER"), ("dxos-agent", "DXOS_AGENT_PROVIDER"),
        ("web", "DXOS_EXTERNAL_LLM"), ("dxos-agent", "DXOS_EXTERNAL_LLM"),
        ("web", "DXOS_DOC_CLASSIFICATION"), ("web", "DXOS_DOC_LIFECYCLE"), ("web", "DXOS_HPDI_ASSESSMENT"), ("web", "DXOS_MONEY_STEP_UP"), ("web", "DXOS_REJECTION_AUDIT"),
        ("web", "DXOS_APP_PUBLIC_LIMIT"), ("keycloak", "DXOS_DEMO_REALM"), ("dxos-cli", "DXOS_ALLOW_DEMO_DATA"),
        ("web", "DXOS_TWO_PERSON_MONEY"), ("web", "DXOS_EMERGENCY_SELF_APPROVAL"), ("web", "DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND"),
        ("web", "DXOS_DEMO_REALM"), ("web", "DXOS_DEMO_SELF_APPROVAL"), ("web", "DXOS_STAFF_TASK_HANDOVER"), ("web", "DXOS_WORKFLOW_RETRY"), ("web", "DXOS_WORKFLOW_RUNS"),
        ("web", "DXOS_CARE_TICKETS"), ("web", "DXOS_QUICK_NOTES"), ("web", "DXOS_DX_JOURNEY"), ("web", "DXOS_ACTION_HUB"), ("web", "DXOS_ANOMALY_DRILLDOWN"), ("web", "DXOS_SOP_LINK"),
        ("mosquitto", "DXOS_MQTT_REQUIRE_STRONG"), ("seaweedfs", "DXOS_S3_REQUIRE_STRONG"),
        ("web", "DXOS_WORKSPACE_DEMO"), ("web", "DXOS_DEPLOYMENT"), ("web", "DXOS_WORKSPACE_ENTITY_SEARCH"),
    }
    # the container says "true" where the compose config says "1": the container wins
    assert flag(m, "web", "DXOS_LABS") == {"service": "web", "name": "DXOS_LABS", "value": "true", "source": "container"}
    # services are not merged: web and the agent disagree and both are recorded
    assert flag(m, "dxos-agent", "DXOS_LABS")["value"] == ""
    assert flag(m, "dxos-agent", "DXOS_AGENT_PROVIDER")["value"] == "openai"
    assert flag(m, "web", "DXOS_EXTERNAL_LLM")["value"] == "true" and flag(m, "dxos-agent", "DXOS_EXTERNAL_LLM")["value"] == ""
    assert flag(m, "web", "DXOS_DOC_CLASSIFICATION") == {"service": "web", "name": "DXOS_DOC_CLASSIFICATION", "value": "1", "source": "container"}
    assert flag(m, "web", "DXOS_DOC_LIFECYCLE") == {"service": "web", "name": "DXOS_DOC_LIFECYCLE", "value": "0", "source": "container"}
    assert flag(m, "web", "DXOS_HPDI_ASSESSMENT")["value"] == ""  # off by default: the running container does not carry it
    assert flag(m, "web", "DXOS_MONEY_STEP_UP") == {"service": "web", "name": "DXOS_MONEY_STEP_UP", "value": "1", "source": "container"}
    assert flag(m, "web", "DXOS_APP_PUBLIC_LIMIT")["value"] == "300=x"  # only the first "=" splits
    # a container that lacks the name: ""
    assert flag(m, "keycloak", "DXOS_DEMO_REALM")["value"] == "" and flag(m, "keycloak", "DXOS_DEMO_REALM")["source"] == "container"


def test_service_without_container_falls_back_to_the_compose_config(stack):
    run, d = stack
    (d / "cid-dxos-cli").write_text("")
    m = manifest(run())
    assert flag(m, "dxos-cli", "DXOS_ALLOW_DEMO_DATA") == {"service": "dxos-cli", "name": "DXOS_ALLOW_DEMO_DATA", "value": "0", "source": "compose-config"}


def test_container_with_another_image_than_the_compose_config_fails(stack):
    run, d = stack
    (d / "container-image-cidweb").write_text("sha256:idweb ghcr.io/x/opentea-web:1.45.0\n")
    r = run()
    assert r.returncode == 1 and r.stdout == ""
    assert "web" in r.stderr and "ghcr.io/x/opentea-web:1.45.0" in r.stderr and "local/opentea-web:1.46.0" in r.stderr


def test_secrets_in_the_container_env_and_the_compose_config_never_appear(stack):
    run, _ = stack
    r = run(env={"DXOS_EVIDENCE_SIGNING_KEY": CANARY})
    assert r.returncode == 0
    assert CANARY not in r.stdout and CANARY not in r.stderr


def test_a_very_large_compose_config_is_not_an_argument_limit_problem(stack):
    run, d = stack
    config = json.loads((d / "config.json").read_text())
    config["services"]["web"]["environment"]["FILLER"] = "x" * 400_000
    (d / "config.json").write_text(json.dumps(config))
    (d / "cid-dxos-cli").write_text("")  # forces the flag read through the compose config too
    assert flag(manifest(run()), "dxos-cli", "DXOS_ALLOW_DEMO_DATA")["value"] == "0"


def test_database_down_gives_nulls_not_an_empty_plugin_list(stack):
    run, d = stack
    (d / "migrations.txt").unlink()
    (d / "apps.txt").unlink()
    r = run()
    m = manifest(r)
    assert m["schema"] == {"latest_migration": None, "applied_count": None}
    assert m["plugins"] is None
    assert "plugins is null" in r.stderr


def test_fresh_stack_has_an_empty_plugin_list(stack):
    run, d = stack
    (d / "apps.txt").write_text("")
    (d / "migrations.txt").write_text("\t0\n")
    m = manifest(run())
    assert m["plugins"] == []
    assert m["schema"] == {"latest_migration": None, "applied_count": 0}


def test_unresolvable_compose_fails_without_output(stack):
    run, d = stack
    (d / "config.json").unlink()
    r = run()
    assert r.returncode != 0 and r.stdout == ""


@pytest.mark.parametrize("base", [("--environment", "e"), ("--environment", "e", "--version", "1", "--commit", "c", "--ui-repo", "x/y")])
def test_bad_arguments_fail(stack, base):
    run, _ = stack
    r = run(base=base)
    assert r.returncode != 0 and r.stdout == ""


def test_allowlist_names_exist_in_the_compose_files():
    """Each service:NAME of the script's FLAGS list is an environment entry of that service in the compose files."""
    block = re.search(r"^FLAGS=\((.*?)^\)", SCRIPT.read_text(encoding="utf-8"), re.S | re.M).group(1)
    pairs = re.findall(r"([a-z][a-z0-9-]*):([A-Z][A-Z0-9_]*)", block)
    assert {n for _, n in pairs} == FLAG_NAMES

    class Loader(yaml.SafeLoader):
        pass

    Loader.add_multi_constructor("!", lambda loader, suffix, node: None)
    env = {}
    for name in ("docker-compose.yml", "docker-compose.release.yml", "docker-compose.demo.yml"):
        services = yaml.load((ROOT / "docker" / name).read_text(encoding="utf-8"), Loader=Loader)["services"]
        for svc, body in services.items():
            env.setdefault(svc, set()).update((body or {}).get("environment") or {})
    for svc, name in pairs:
        assert name in env.get(svc, set()), f"{svc} does not set {name}"


def test_the_ten_services_have_a_release_image():
    class Loader(yaml.SafeLoader):
        pass

    Loader.add_multi_constructor("!", lambda loader, suffix, node: None)
    services = yaml.load((ROOT / "docker" / "docker-compose.release.yml").read_text(encoding="utf-8"), Loader=Loader)["services"]
    assert all("image" in services[s] for s in SERVICES)


def test_workflow_writes_the_manifest_in_the_acceptance_job_only():
    jobs = yaml.safe_load((ROOT / ".github" / "workflows" / "release-acceptance.yml").read_text(encoding="utf-8"))["jobs"]
    steps = jobs["acceptance"]["steps"]
    write = [x for x in steps if "scripts/release-manifest.sh" in x.get("run", "")]
    assert len(write) == 1 and write[0]["if"] == "always()"
    # The Workspace override probe (W3-19) and Core flag-on probes run after the manifest so the manifest records default flags. Nothing else may sit between.
    between = [x.get("name") for x in steps[steps.index(write[0]) + 1 : next(i for i, x in enumerate(steps) if x.get("name") == "Collect compose logs")]]
    assert between == [
        "Workspace demo override probe (web with DXOS_WORKSPACE_DEMO=1 on the release stack)",
        "Browser probes (release project, money step-up)",
        "Load the document classification lot fixture",
        "Browser probes (release project, document classification)",
        "Browser probes (release project, HPDI-Mini)",
    ]
    assert "exit 1" in write[0]["run"] and "::error::" in write[0]["run"] and "mv " in write[0]["run"]
    scrub = next(x for x in steps if x.get("id") == "scrub")
    assert "release-manifest.json" in scrub["run"]
    upload = next(x for x in steps if str(x.get("uses", "")).startswith("actions/upload-artifact"))
    assert any(line.strip().endswith("/release-manifest.json") for line in upload["with"]["path"].splitlines())
    assert "web-before-stepup.log" in scrub["run"] and any(line.strip().endswith("/web-before-stepup.log") for line in upload["with"]["path"].splitlines())
    assert not [x for x in jobs["upgrade-rehearsal"]["steps"] if "release-manifest" in str(x)]


def test_workflow_override_probe_sets_the_flag_and_checks_the_container():
    jobs = yaml.safe_load((ROOT / ".github" / "workflows" / "release-acceptance.yml").read_text(encoding="utf-8"))["jobs"]
    steps = jobs["acceptance"]["steps"]
    probe = next(x for x in steps if str(x.get("name", "")).startswith("Workspace demo override probe"))
    run = probe["run"]
    # Only web is recreated, with the same compose files, and the flag reaches it through docker/.env.local.
    assert "up -d --no-deps --force-recreate --wait web" in run
    assert "DXOS_WORKSPACE_DEMO=1" in run and "docker/.env.local" in run
    # The probe fails unless the container really has the flag and the production marker.
    assert '[ "$FLAG" = "1" ]' in run and '[ "$MARKER" = "production" ]' in run
    assert "release-workspace-demo-off" in run
    # The web logs of the earlier run are kept before the recreate, scrubbed and uploaded, and web answers before the spec starts.
    assert "compose-web-before-override.log" in run
    assert "--retry" in run and "http://localhost:3000/login" in run
    scrub = next(x for x in steps if x.get("id") == "scrub")
    assert "compose-web-before-override.log" in scrub["run"]
    upload = next(x for x in steps if str(x.get("uses", "")).startswith("actions/upload-artifact"))
    assert any(line.strip().endswith("/compose-web-before-override.log") for line in upload["with"]["path"].splitlines())


def test_workflow_demo_off_probe_runs_after_the_audit_check_and_before_the_manifest():
    jobs = yaml.safe_load((ROOT / ".github" / "workflows" / "release-acceptance.yml").read_text(encoding="utf-8"))["jobs"]
    steps = jobs["acceptance"]["steps"]
    names = [x.get("name", "") for x in steps]
    demo_off = names.index("Browser probes (release project, Workspace demo off)")
    # A Workspace failure must not hide the audit evidence: the audit check runs before it, and the manifest still follows it.
    assert names.index("Check the audit trail for the household writes") < demo_off < names.index("Write the release manifest")

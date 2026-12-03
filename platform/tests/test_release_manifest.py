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
    "DXOS_LABS", "DXOS_AGENT_PROVIDER", "DXOS_APP_PUBLIC_LIMIT", "DXOS_DEMO_REALM", "DXOS_ALLOW_DEMO_DATA",
    "DXOS_MQTT_REQUIRE_STRONG", "DXOS_S3_REQUIRE_STRONG",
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
  inspect) cat "$d/container-image-${@: -1}" || exit 1 ;;
  image) t="${@: -1}"; [ -f "$d/image-$t" ] || exit 1; cat "$d/image-$t" ;;
esac
"""


def compose_config():
    services = {s: {"image": f"local/opentea-{s}:1.46.0", "environment": {"DXOS_INTERNAL_GATEWAY_SECRET": CANARY, "AUTH_SECRET": CANARY}} for s in SERVICES}
    services["web"]["environment"].update({"DXOS_LABS": "1", "DXOS_AGENT_PROVIDER": "ollama", "DXOS_APP_PUBLIC_LIMIT": "10"})
    services["dxos-agent"]["environment"].update({"DXOS_LABS": "1", "DXOS_AGENT_PROVIDER": "ollama", "ANTHROPIC_API_KEY": CANARY})
    services["keycloak"] = {"environment": {"KEYCLOAK_ADMIN_PASSWORD": CANARY}}
    services["dxos-cli"] = {"environment": {"DXOS_ALLOW_DEMO_DATA": "0"}}
    services["mosquitto"] = {"environment": {"DXOS_MQTT_REQUIRE_STRONG": "1"}}
    services["seaweedfs"] = {"environment": {"DXOS_S3_REQUIRE_STRONG": "1"}}
    return {"services": services}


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
            (d / f"container-image-cid{s}").write_text(f"sha256:id{s}\n")
            # an image made by docker build or docker load has no RepoDigests; the pulled postgres image has one
            digests = '["ghcr.io/x/opentea-postgres@sha256:abc"]' if s == "postgres" else "[]"
            (d / f"image-sha256:id{s}").write_text(f"sha256:id{s} {digests}\n")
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
        assert set(i) == {"service", "image", "id", "repo_digest"}
        assert i["image"].startswith("local/opentea-") and i["id"].startswith("sha256:")
    assert m["schema"] == {"latest_migration": "20261202090000_w2_core_outbox", "applied_count": 57}
    assert m["plugins"] == [{"id": "hello", "version": "0.1.0"}, {"id": "vitality", "version": "0.3.2"}]
    assert all(isinstance(v, str) for v in m["flags"].values())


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


def test_flags_are_exactly_the_allowlist_and_unset_is_empty(stack):
    run, _ = stack
    flags = manifest(run())["flags"]
    assert set(flags) == FLAG_NAMES
    assert flags["DXOS_LABS"] == "1"
    assert flags["DXOS_MQTT_REQUIRE_STRONG"] == "1"
    assert flags["DXOS_DEMO_REALM"] == ""  # no demo overlay in this stack: unset is "", not omitted


def test_secret_outside_the_allowlist_never_appears(stack):
    run, _ = stack
    r = run(env={"DXOS_LABS": CANARY + "-env"})
    assert r.returncode == 0
    assert CANARY not in r.stdout and CANARY not in r.stderr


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


def test_workflow_writes_the_manifest_into_the_uploaded_files():
    text = (ROOT / ".github" / "workflows" / "release-acceptance.yml").read_text(encoding="utf-8")
    assert text.count("scripts/release-manifest.sh") == 2
    assert text.count("release-manifest.json") >= 3  # written and listed for upload in both jobs

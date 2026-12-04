# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers

import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import main
from tests.test_model_selection import GENERAL_VERSION, TEA_VERSION, _post, model_dir, write_registry  # noqa: F401


def _health_with(tmp_path, model_dir, monkeypatch, change):
    copy = tmp_path / "models"
    shutil.copytree(model_dir, copy)
    change(copy)
    monkeypatch.setattr(main, "MODEL_DIR", copy)
    monkeypatch.delenv("TEA_CONFIDENCE_THRESHOLD", raising=False)
    with TestClient(main.app) as client:
        return client.get("/health").json(), _post(client, "?model=tea").status_code, _post(client).status_code


def _tamper(copy):
    with open(copy / "tea_leaf_model.keras", "ab") as handle:
        handle.write(b"tampered")


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (_tamper, "sha256 mismatch"),
        (lambda copy: write_registry(copy, sha256="0" * 64), "sha256 mismatch"),
        (lambda copy: (copy / "tea" / "registry.json").unlink(), "registry.json missing"),
        (lambda copy: (copy / "tea" / "registry.json").write_text("{not json"), "registry.json unreadable"),
    ],
)
def test_tea_refused_when_the_registry_does_not_match(tmp_path, model_dir, monkeypatch, change, reason):
    health, tea_status, general_status = _health_with(tmp_path, model_dir, monkeypatch, change)
    assert health["models"] == {"general": True, "tea": False}
    assert health["versions"] == {"general": GENERAL_VERSION, "tea": None}
    assert health["reasons"] == {"general": None, "tea": reason}
    assert tea_status == 503
    assert general_status == 200  # the general model keeps working


def test_tea_loads_when_the_registry_matches(tmp_path, model_dir, monkeypatch):
    health, tea_status, _ = _health_with(tmp_path, model_dir, monkeypatch, lambda copy: None)
    assert health["versions"] == {"general": GENERAL_VERSION, "tea": TEA_VERSION}
    assert health["reasons"] == {"general": None, "tea": None}
    assert tea_status == 200


def _tamper_general(copy):
    with open(copy / "leaf_disease_model.keras", "ab") as handle:
        handle.write(b"tampered")


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (_tamper_general, "sha256 mismatch"),
        (lambda copy: write_registry(copy, sha256="0" * 64, name="general"), "sha256 mismatch"),
        (lambda copy: (copy / "general" / "registry.json").unlink(), "registry.json missing"),
        (lambda copy: (copy / "general" / "registry.json").write_text("{not json"), "registry.json unreadable"),
        (lambda copy: (copy / "leaf_disease_model.keras").unlink(), "model file missing"),
    ],
)
def test_general_refused_when_the_registry_does_not_match(tmp_path, model_dir, monkeypatch, change, reason):
    health, tea_status, general_status = _health_with(tmp_path, model_dir, monkeypatch, change)
    assert health["model_loaded"] is False
    assert health["models"] == {"general": False, "tea": True}
    assert health["versions"] == {"general": None, "tea": TEA_VERSION}
    assert health["reasons"] == {"general": reason, "tea": None}
    assert general_status == 503
    assert tea_status == 200  # the tea model keeps working


def test_general_loads_when_the_registry_matches(tmp_path, model_dir, monkeypatch):
    health, _, general_status = _health_with(tmp_path, model_dir, monkeypatch, lambda copy: None)
    assert health["model_loaded"] is True
    assert health["versions"]["general"] == GENERAL_VERSION
    assert health["reasons"]["general"] is None
    assert general_status == 200


def test_committed_general_registry_matches_models_sha256():
    root = Path(__file__).resolve().parents[3]
    registry = json.loads((root / "ai-models" / "general" / "registry.json").read_text(encoding="utf-8"))
    lines = [line.split(maxsplit=1) for line in (root / "models.sha256").read_text(encoding="utf-8").splitlines() if line.strip()]
    pinned = {path.strip(): digest for digest, path in lines}
    assert pinned["ai-models/" + registry["file"]] == registry["sha256"]

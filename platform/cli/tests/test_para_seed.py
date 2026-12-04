# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
import json

import pytest

from dxos_cli.__main__ import main
from dxos_cli.para_seed import (
    ALLOWED_READ_ROLES,
    CLASSIFICATION,
    DATA_STATUS,
    EXCLUDED_READ_ROLES,
    PARA_CATEGORIES,
    PUBLICATION_STATUS,
    SYNTHETIC_HEADER,
    ParaSeedError,
    ParaTemplate,
    SYNTHETIC_TEMPLATES,
    assert_zero_pii,
    build_para_seed_bundle,
    run_para_seed,
)


def test_bundle_covers_all_four_para_categories_with_po_item_13_invariants():
    bundle = build_para_seed_bundle("TC")

    assert bundle["htx_code"] == "TC"
    assert bundle["data_status"] == DATA_STATUS == "synthetic"
    assert bundle["publication_status"] == PUBLICATION_STATUS == "PUBLISHED"
    assert bundle["classification"] == CLASSIFICATION == "INTERNAL"
    assert tuple(bundle["allowed_read_roles"]) == ALLOWED_READ_ROLES == (
        "platform_admin",
        "manager",
        "officer",
    )
    assert "accountant" not in bundle["allowed_read_roles"]
    assert "farmer" not in bundle["allowed_read_roles"]
    assert set(EXCLUDED_READ_ROLES) == {"accountant", "farmer"}

    categories = {doc["category"] for doc in bundle["documents"]}
    assert categories == set(PARA_CATEGORIES) == {"projects", "areas", "resources", "archive"}

    for doc in bundle["documents"]:
        assert doc["data_status"] == "synthetic"
        assert doc["publication_status"] == "PUBLISHED"
        assert doc["classification"] == "INTERNAL"
        assert doc["allowed_read_roles"] == ["platform_admin", "manager", "officer"]
        assert "accountant" not in doc["allowed_read_roles"]
        assert "farmer" not in doc["allowed_read_roles"]
        assert doc["content"].startswith(SYNTHETIC_HEADER)


@pytest.mark.parametrize(
    "pii_sample",
    [
        "Liên hệ cán bộ qua số 0912345678 để xác nhận.",
        "Số điện thoại +84 912 345 678 của hộ.",
        "Số CCCD 001099012345 đã đối chiếu.",
        "Chuyển khoản STK: 1900123456789 tại ngân hàng.",
        "Số tài khoản ngân hàng 102938475601",
        "Email hỗ trợ nongdan@example.com",
    ],
)
def test_assert_zero_pii_rejects_pii_samples(pii_sample):
    with pytest.raises(ParaSeedError, match="PII"):
        assert_zero_pii(pii_sample, label="test.md")


def test_build_bundle_rejects_template_containing_pii():
    bad_templates = (
        ParaTemplate("projects", "p.md", "P", "SĐT: 0912345678"),
        ParaTemplate("areas", "a.md", "A", "Nội dung sạch"),
        ParaTemplate("resources", "r.md", "R", "Nội dung sạch"),
        ParaTemplate("archive", "ar.md", "AR", "Nội dung sạch"),
    )
    with pytest.raises(ParaSeedError, match="PII"):
        build_para_seed_bundle("TC", templates=bad_templates)


@pytest.mark.parametrize("env_key", ["DXOS_ENV", "APP_ENV"])
def test_production_guard_refuses_non_dry_run(monkeypatch, tmp_path, env_key, capsys):
    monkeypatch.delenv("DXOS_ENV", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.setenv(env_key, "production")

    with pytest.raises(ParaSeedError, match="production"):
        run_para_seed("TC", output_dir=tmp_path)

    assert main(["para", "seed", "TC", "--output-dir", str(tmp_path)]) == 1
    assert "production" in capsys.readouterr().err
    assert list(tmp_path.iterdir()) == []

    # --dry-run remains permitted for inspection without writing any files
    assert main(["para", "seed", "TC", "--dry-run"]) == 0
    assert "[DRY-RUN]" in capsys.readouterr().out


def test_cli_para_seed_writes_deterministic_bundle_to_output_dir(monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("DXOS_ENV", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)

    out1 = tmp_path / "run1"
    out2 = tmp_path / "run2"

    assert main(["para", "seed", "TC", "--output-dir", str(out1)]) == 0
    stdout1 = capsys.readouterr().out
    assert "synthetic PARA" in stdout1

    assert main(["para", "seed", "TC", "--output-dir", str(out2)]) == 0
    capsys.readouterr()

    for category in PARA_CATEGORIES:
        assert (out1 / category).is_dir()
        md_files = list((out1 / category).glob("*.md"))
        assert len(md_files) >= 1
        assert md_files[0].read_text(encoding="utf-8").startswith(SYNTHETIC_HEADER)

    manifest1 = json.loads((out1 / "manifest.json").read_text(encoding="utf-8"))
    manifest2 = json.loads((out2 / "manifest.json").read_text(encoding="utf-8"))
    assert manifest1 == manifest2
    assert (out1 / "manifest.json").read_text(encoding="utf-8") == (out2 / "manifest.json").read_text(encoding="utf-8")


def test_cli_para_seed_without_output_dir_prints_structured_json(monkeypatch, capsys):
    monkeypatch.delenv("DXOS_ENV", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)

    assert main(["para", "seed"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["htx_code"] == "TC"
    assert payload["data_status"] == "synthetic"
    assert payload["publication_status"] == "PUBLISHED"
    assert payload["classification"] == "INTERNAL"
    assert payload["allowed_read_roles"] == ["platform_admin", "manager", "officer"]
    assert payload["categories"] == ["projects", "areas", "resources", "archive"]


def test_para_seed_bundle_and_cooperative_templates_hold_no_personal_data():
    # PO item 13: no personal data. A hit names the file and the line; this test never edits template text.
    from pathlib import Path

    root = Path(__file__).resolve().parents[3] / "docs" / "templates" / "para-tea-cooperative"
    files = sorted(p for p in root.rglob("*") if p.is_file() and p.suffix in (".md", ".csv"))
    assert len(files) > 60
    hits = []
    for path in files:
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            try:
                assert_zero_pii(line, label=f"{path.relative_to(root)}:{number}")
            except ParaSeedError as exc:
                hits.append(str(exc))
    assert hits == []
    for doc in build_para_seed_bundle("TC")["documents"]:
        assert_zero_pii(doc["content"], label=doc["relative_path"])


CAUGHT = [
    "SĐT: 0912345678.", "Liên hệ 0912345678, nhé", "0912.345.678", "ĐT.0912345678", "(+84) 912 345 678", "+84 912 345 678", "tel 091 234 5678", "(0912345678)",
    "024 3825 1234", "(024) 3825 1234", "SĐT 84 912 345 678", "SĐT: 84912345678", "84912345678", "gọi 84912345678.", "MST: 8012345678", "Mã số thuế 8012345678-001", "Hộ chiếu B1234567", "Passport No. C12345678",
    "CCCD 001 234 567 890", "số 001.234.567.890.", "001234567890", "CMND: 123 456 789", "số CMND 123456789", "Căn cước công dân số: 123.456.789.",
]
NOT_CAUGHT = [
    "Phiên bản 1.2.3", "ngày 04-12-2026", "0.5 kg mỗi sào", "giá 1.500.000 đồng", "mã a1b2c3d4e5f60718", "tổng 100000000 đồng", "tỷ lệ 0.912345678",
    "6f2c9a10-1b3d-4e5f-8a01-0000000000c1", "diện tích 12.345 m2", "84000000 đồng", "tổng 84.000.000 đồng", "lô LOT-0912-2026", "mã số lô 8012", "hộ chiếu của xã viên", "bón 120 kg N, 60 kg P2O5, 90 kg K2O",
]


@pytest.mark.parametrize("text", CAUGHT)
def test_personal_data_patterns_catch_the_common_forms(text):
    with pytest.raises(ParaSeedError):
        assert_zero_pii(text)


@pytest.mark.parametrize("text", NOT_CAUGHT)
def test_personal_data_patterns_leave_ordinary_numbers_alone(text):
    assert_zero_pii(text)


def test_every_template_name_is_already_safe_for_the_upload_route():
    # The upload route rewrites a name (anything outside [a-zA-Z0-9.-_] becomes _) and the catalogue title is that name; a leading dot is rewritten later, by the lifecycle safeFileName;
    # the seed finds a document by it. A future unsafe or uuid-like name must fail here, not in a cooperative.
    import re
    from pathlib import Path

    uuid_start = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-")
    root = Path(__file__).resolve().parents[3] / "docs" / "templates" / "para-tea-cooperative"
    names = [p.name for p in root.rglob("*") if p.is_file() and p.suffix in (".md", ".csv")] + [t.filename for t in SYNTHETIC_TEMPLATES]
    assert len(names) > 60
    unsafe = [n for n in names if not n.isascii() or re.sub(r"[^a-zA-Z0-9.\-_]", "_", n) != n or n.startswith(".") or uuid_start.match(n) or len(n) > 200]
    assert unsafe == []

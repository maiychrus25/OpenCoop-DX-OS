# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Synthetic-only PARA knowledge seeder (PO Item 13, 2026-12-04).

Produces deterministic, zero-PII synthetic cooperative templates across all four
PARA categories (`projects`, `areas`, `resources`, `archive`) at `PUBLISHED` +
`INTERNAL`, restricted to `platform_admin`, `manager`, and `officer` before pilot.
"""
from dataclasses import asdict, dataclass
import hashlib
import json
import os
from pathlib import Path
import re
from typing import Callable, Mapping, Sequence

PARA_CATEGORIES: tuple[str, ...] = ("projects", "areas", "resources", "archive")
CATEGORY_FOLDERS: dict[str, str] = {
    "projects": "Projects",
    "areas": "Areas",
    "resources": "Resources",
    "archive": "Archives",
}

SYNTHETIC_HEADER = "[DỮ LIỆU TỔNG HỢP - MẪU THỬ NGHIỆM]"
DATA_STATUS = "synthetic"
PUBLICATION_STATUS = "PUBLISHED"
CLASSIFICATION = "INTERNAL"
ALLOWED_READ_ROLES: tuple[str, ...] = ("platform_admin", "manager", "officer")
EXCLUDED_READ_ROLES: tuple[str, ...] = ("accountant", "farmer")

HTX_CODE_RE = re.compile(r"^[A-Z0-9_-]{1,20}$")

# PII detection patterns (zero-PII invariant for synthetic PARA templates)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# A number may end a sentence ("0912345678.") or follow a label ("ĐT.0912345678"): it must not sit inside a word or a longer number
# (a word character, comma or dash before; a decimal point after a digit before), nor be followed by a word character, a dash or one more decimal group.
PHONE_RE = re.compile(
    r"(?<![\w,-])(?<!\d\.)(?:"
    r"\(?\+84\)?(?:[ .-]?\d){8,9}"  # +84 912 345 678, (+84) 912 345 678
    r"|0(?!\.)(?:[ .-]?\d){8,10}"  # 0912345678, 0912.345.678, the 11-digit landline 024 3825 1234
    r"|\(0\d{1,3}\)(?:[ .-]?\d){7,8}"  # (024) 3825 1234
    r"|84[ .-]\d{2,3}[ .-]\d{3}[ .-]?\d{3,4}"  # a country code without the plus, spaced like a phone
    r")(?![\w-]|\.\d)"
)
# Without the plus and without spaces, "84912345678" is a phone only next to a phone word (84000000 is an amount).
PHONE_LABELLED_RE = re.compile(r"(?i)(?:sđt|đt|tel|phone|hotline|zalo|điện\s+thoại|liên\s+hệ)\D{0,12}(?<![\d.])84\d{9}(?![\w-]|[.,]?\d)")
TAX_CODE_RE = re.compile(r"(?i)(?:\bmst\b|mã\s+số\s+thuế|tax\s*(?:code|id))\D{0,15}(?<![\d.])\d{10}(?:-\d{3})?(?![\w-]|[.,]?\d)")
PASSPORT_RE = re.compile(r"(?i)(?:hộ\s+chiếu|passport)\D{0,15}(?<![\w])[A-Z]\d{7,8}(?![\w-])")
CCCD_RE = re.compile(r"(?<![\w,-])(?<!\d\.)\d{3}(?:[ .]?\d{3}){3}(?![\w-]|[.,]\d)")
# The old 9-digit identity number is told from any 9-digit amount only by its label.
CMND_RE = re.compile(r"(?i)(?:cmnd|cmt|cccd|căn\s+cước|chứng\s+minh(?:\s+nhân\s+dân)?|số\s+định\s+danh)\D{0,20}?(?<![\d.])\d{3}(?:[ .]?\d{3}){2}(?![\w-]|[.,]?\d)")
BANK_ACCOUNT_KEYWORD_RE = re.compile(
    r"(?i)\b(?:stk|số\s+tài\s+khoản|số\s+tk|tài\s+khoản(?:\s+ngân\s+hàng)?|bank\s+account|account(?:\s+no|\s+number)?|acct)\b\s*[:#.-]?\s*\d(?:[ .-]?\d){6,18}(?!\d)"
)
BANK_ACCOUNT_BARE_RE = re.compile(r"(?<![\da-fA-F-])\d{13,16}(?![\da-fA-F-])")


class ParaSeedError(Exception):
    """Raised when synthetic PARA seed invariants or environment guards fail."""


@dataclass(frozen=True)
class ParaTemplate:
    category: str
    filename: str
    title: str
    body: str


@dataclass(frozen=True)
class ParaSeedDocument:
    category: str
    filename: str
    relative_path: str
    object_key: str
    title: str
    data_status: str
    publication_status: str
    classification: str
    allowed_read_roles: tuple[str, ...]
    sha256: str
    content: str


SYNTHETIC_TEMPLATES: tuple[ParaTemplate, ...] = (
    ParaTemplate(
        category="projects",
        filename="spring-tea-plan-template.md",
        title="Kế hoạch vụ chè xuân mẫu (tổng hợp)",
        body=(
            "# Kế hoạch vụ chè xuân mẫu\n\n"
            "Tài liệu tổng hợp dùng cho diễn tập quy trình lập kế hoạch thu hái đầu vụ.\n\n"
            "- Mục tiêu sản lượng giả định: theo định mức lô thử nghiệm tại HTX mẫu.\n"
            "- Các mốc kiểm tra: rà soát nhật ký canh tác, kiểm tra thời gian cách ly trước thu hái, nghiệm thu lô.\n"
            "- Lưu ý: không sử dụng làm số liệu vận hành thật.\n"
        ),
    ),
    ParaTemplate(
        category="areas",
        filename="cooperative-governance-checklist.md",
        title="Danh mục kiểm tra vận hành HTX mẫu (tổng hợp)",
        body=(
            "# Danh mục kiểm tra vận hành HTX mẫu\n\n"
            "Hướng dẫn tổng hợp cho ban quản trị và cán bộ kỹ thuật khi rà soát hồ sơ định kỳ.\n\n"
            "1. Kiểm tra danh sách thửa sản xuất và phân công cán bộ phụ trách.\n"
            "2. Đối chiếu nhật ký chăm sóc và nhật ký thu hoạch trước khi lập lô.\n"
            "3. Xác nhận phân loại tài liệu trước khi chia sẻ nội bộ.\n"
        ),
    ),
    ParaTemplate(
        category="resources",
        filename="tea-cultivation-reference.md",
        title="Tài liệu tham khảo kỹ thuật canh tác chè (tổng hợp)",
        body=(
            "# Tài liệu tham khảo kỹ thuật canh tác chè\n\n"
            "Tài liệu tổng hợp kiến thức nền về đốn chè, bón phân cân đối và quản lý dịch hại tổng hợp.\n\n"
            "- Theo dõi độ ẩm đất và sâu bệnh định kỳ theo vùng trồng.\n"
            "- Tuân thủ đúng quy trình vệ sinh dụng cụ thu hái và bảo quản búp tươi.\n"
            "- Tài liệu chỉ phục vụ thử nghiệm RAG ở mức INTERNAL trước pilot.\n"
        ),
    ),
    ParaTemplate(
        category="archive",
        filename="archived-season-summary-template.md",
        title="Mẫu tổng kết mùa vụ đã lưu trữ (tổng hợp)",
        body=(
            "# Mẫu tổng kết mùa vụ đã lưu trữ\n\n"
            "Bản mẫu tổng hợp minh họa cấu trúc hồ sơ đã đóng thuộc ngăn lưu trữ.\n\n"
            "- Trạng thái hồ sơ: chỉ đọc, phục vụ kiểm thử tra cứu lịch sử tổng hợp.\n"
            "- Không chứa thông tin cá nhân, số điện thoại, căn cước hay tài khoản ngân hàng.\n"
        ),
    ),
)


def assert_zero_pii(content: str, *, label: str = "<template>") -> None:
    """Reject Vietnamese phone numbers, 12-digit CCCD, bank account numbers, or emails."""
    checks: tuple[tuple[str, re.Pattern[str]], ...] = (
        ("email", EMAIL_RE),
        ("số điện thoại Việt Nam", PHONE_RE),
        ("số CCCD 12 chữ số", CCCD_RE),
        ("số CMND 9 chữ số", CMND_RE),
        ("số điện thoại có mã quốc gia không dấu cộng", PHONE_LABELLED_RE),
        ("mã số thuế", TAX_CODE_RE),
        ("số hộ chiếu", PASSPORT_RE),
        ("số tài khoản ngân hàng", BANK_ACCOUNT_KEYWORD_RE),
        ("chuỗi số tài khoản/thẻ dài", BANK_ACCOUNT_BARE_RE),
    )
    for kind, pattern in checks:
        if pattern.search(content):
            raise ParaSeedError(
                f"Phát hiện dữ liệu nghi ngờ PII ({kind}) trong {label}: "
                "para seed chỉ được chứa dữ liệu tổng hợp không PII."
            )


def assert_not_production(env: Mapping[str, str] | None = None, *, dry_run: bool = False) -> None:
    """Refuse non-dry-run execution when DXOS_ENV=production or APP_ENV=production."""
    if dry_run:
        return
    source = os.environ if env is None else env
    for key in ("DXOS_ENV", "APP_ENV"):
        if source.get(key, "").strip().lower() == "production":
            raise ParaSeedError(
                f"Từ chối chạy para seed ở môi trường production ({key}=production). "
                "Chỉ chạy ngoài production hoặc dùng --dry-run."
            )


def validate_htx_code(htx_code: str) -> str:
    if not isinstance(htx_code, str) or not HTX_CODE_RE.fullmatch(htx_code):
        raise ParaSeedError(f"Mã HTX '{htx_code}' không hợp lệ (chỉ gồm A-Z, 0-9, _ và -, tối đa 20 ký tự)")
    return htx_code


def build_para_seed_bundle(
    htx_code: str = "TC",
    templates: Sequence[ParaTemplate] = SYNTHETIC_TEMPLATES,
) -> dict:
    """Build and validate a deterministic synthetic-only PARA bundle across all 4 categories."""
    code = validate_htx_code(htx_code)
    if any(role in ALLOWED_READ_ROLES for role in EXCLUDED_READ_ROLES):
        raise ParaSeedError("accountant và farmer không được phép có trong allowed_read_roles trước pilot")

    documents: list[ParaSeedDocument] = []
    seen_categories: set[str] = set()
    for tpl in templates:
        if tpl.category not in CATEGORY_FOLDERS:
            raise ParaSeedError(f"Danh mục PARA không hợp lệ: {tpl.category}")
        seen_categories.add(tpl.category)
        full_content = f"{SYNTHETIC_HEADER}\n\n{tpl.body.lstrip()}"
        if not full_content.startswith(SYNTHETIC_HEADER):
            raise ParaSeedError(f"Thiếu tiêu đề tổng hợp bắt buộc ở {tpl.filename}")
        rel_path = f"{tpl.category}/{tpl.filename}"
        assert_zero_pii(full_content, label=rel_path)
        digest = hashlib.sha256(full_content.encode("utf-8")).hexdigest()
        object_key = f"para/{code}/{CATEGORY_FOLDERS[tpl.category]}/{tpl.filename}"
        documents.append(
            ParaSeedDocument(
                category=tpl.category,
                filename=tpl.filename,
                relative_path=rel_path,
                object_key=object_key,
                title=tpl.title,
                data_status=DATA_STATUS,
                publication_status=PUBLICATION_STATUS,
                classification=CLASSIFICATION,
                allowed_read_roles=ALLOWED_READ_ROLES,
                sha256=digest,
                content=full_content,
            )
        )

    missing = [cat for cat in PARA_CATEGORIES if cat not in seen_categories]
    if missing:
        raise ParaSeedError(f"Thiếu danh mục PARA bắt buộc: {', '.join(missing)}")

    return {
        "htx_code": code,
        "data_status": DATA_STATUS,
        "synthetic_header": SYNTHETIC_HEADER,
        "publication_status": PUBLICATION_STATUS,
        "classification": CLASSIFICATION,
        "allowed_read_roles": list(ALLOWED_READ_ROLES),
        "excluded_read_roles": list(EXCLUDED_READ_ROLES),
        "categories": list(PARA_CATEGORIES),
        "documents": [
            {
                **asdict(doc),
                "allowed_read_roles": list(doc.allowed_read_roles),
            }
            for doc in documents
        ],
    }


def write_para_seed_bundle(bundle: dict, output_dir: Path) -> list[Path]:
    """Write deterministic Markdown files across the 4 PARA folders plus manifest.json."""
    written: list[Path] = []
    output_dir.mkdir(parents=True, exist_ok=True)
    for category in PARA_CATEGORIES:
        (output_dir / category).mkdir(parents=True, exist_ok=True)
    for doc in bundle["documents"]:
        target = output_dir / doc["relative_path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(doc["content"], encoding="utf-8")
        written.append(target)
    manifest_path = output_dir / "manifest.json"
    manifest_path.write_text(
        json.dumps(bundle, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    written.append(manifest_path)
    return written


def run_para_seed(
    htx_code: str = "TC",
    *,
    output_dir: Path | None = None,
    dry_run: bool = False,
    env: Mapping[str, str] | None = None,
    say: Callable[[str], None] = print,
    emit_json: bool = False,
) -> dict:
    """Validate environment & zero-PII invariants, then output or write the synthetic bundle."""
    assert_not_production(env, dry_run=dry_run)
    bundle = build_para_seed_bundle(htx_code)
    if dry_run:
        if not emit_json:
            for doc in bundle["documents"]:
                say(
                    f"[DRY-RUN] {doc['object_key']} "
                    f"({doc['data_status']}, {doc['publication_status']}, {doc['classification']})"
                )
            say(f"Kế hoạch synthetic PARA ({bundle['htx_code']}): {len(bundle['documents'])} tệp")
        return bundle

    if output_dir is not None:
        written = write_para_seed_bundle(bundle, output_dir)
        if not emit_json:
            say(
                f"Đã ghi {len(written)} tệp synthetic PARA ({bundle['htx_code']}, "
                f"{bundle['publication_status']}/{bundle['classification']}) vào {output_dir}"
            )
    return bundle

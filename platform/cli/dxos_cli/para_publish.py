# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""`./dxos para seed` with the document lifecycle on: each uploaded template becomes a managed INTERNAL document with one PUBLISHED version.

Only the existing web routes, the same rules as for a person: the first manager's session adopts and submits, a SECOND manager's session
reviews and publishes (the author of a version never reviews or publishes it). No second session: the templates wait at SUBMITTED.
The lifecycle is off only when GET /api/documents/catalog answers 404 (the routes do not exist then); any other answer that is not the list is an error.
Standard library only and run as `python3 -I <this file>`, so it works on the system Python 3.9 (hence the annotations import). Cookies are never printed
and never sent to another origin (redirects are not followed).
"""
from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

CATEGORY = {"1-projects": "Projects", "2-areas": "Areas", "3-resources": "Resources", "4-archives": "Archives"}
TYPES = (".md", ".csv")
SELF_APPROVAL = "SELF_APPROVAL_FORBIDDEN"


@dataclass(frozen=True)
class Template:
    path: str  # Resources/<folder>/<name>: the path the manifest and SEED_TEMPLATE_LEVEL know
    name: str
    zone: str
    sha256: str

    @property
    def safe_name(self) -> str:
        """What the upload route makes of the name, and so what the listing and the catalogue title show."""
        return re.sub(r"[^a-zA-Z0-9.\-_]", "_", self.name)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # a 3xx stays an error: the Cookie header must not follow it to another origin


_OPENER = urllib.request.build_opener(_NoRedirect)


class _Web:
    def __init__(self, base: str):
        self.base = base.rstrip("/")

    def call(self, cookie: str, method: str, route: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, object]:
        """(status, parsed body); status 0 is a network error."""
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base + route, data=data, method=method, headers={"Cookie": cookie, "Content-Type": "application/json", **(headers or {})})
        try:
            with _OPENER.open(request, timeout=60) as res:
                return res.status, _json(res.read())
        except urllib.error.HTTPError as err:
            return err.code, _json(err.read())
        except (OSError, http.client.HTTPException):
            return 0, None


def _json(raw: bytes) -> object:
    try:
        return json.loads(raw)
    except ValueError:
        return None


def _code(payload: object) -> str:
    error = payload.get("error") if isinstance(payload, dict) else None
    return error.get("code", "") if isinstance(error, dict) else ""


def _data(payload: object) -> object:
    return payload.get("data") if isinstance(payload, dict) else None


def template_plan(template_dir: Path) -> list[Template]:
    """The same files `./dxos para seed` uploads: .md and .csv under the four category folders."""
    plan = []
    for root, dirs, files in os.walk(template_dir):
        dirs.sort()
        top, _, rest = os.path.relpath(root, template_dir).partition(os.sep)
        if top not in CATEGORY:
            continue
        for name in sorted(files):
            if name.endswith(TYPES):
                path = "/".join([CATEGORY[top]] + ([rest.replace(os.sep, "/")] if rest else []) + [name])
                plan.append(Template(path, name, CATEGORY[top].upper(), hashlib.sha256((Path(root) / name).read_bytes()).hexdigest()))
    return plan


class _Seeder:
    def __init__(self, htx: str, manifest: dict, web: _Web, cookie_1: str, cookie_2: str, say: Callable[[str], None]):
        self.htx, self.manifest, self.web, self.c1, self.c2, self.say = htx, manifest, web, cookie_1, cookie_2, say
        self.counts = {"published": 0, "scan_wait": 0, "second_wait": 0, "skipped": 0, "refused": 0}
        self.claimed: set[str] = set()
        self.folders: dict[str, list] = {}
        self.second_stopped = ""  # "same_person" or "denied": the second session is not used again

    def refuse(self, item: Template, why: str) -> None:
        self.counts["refused"] += 1
        self.say(f"Từ chối {item.path}: {why}")

    def failed(self, item: Template, method: str, route: str, status: int) -> None:
        self.refuse(item, f"{method} {route} -> {status}" if status else f"{method} {route}: lỗi mạng, không gửi gì thêm cho mẫu này")

    def read_catalog(self, cookie: str) -> tuple[int, list]:
        status, payload = self.web.call(cookie, "GET", "/api/documents/catalog")
        data = _data(payload)
        return status, data if status == 200 and isinstance(data, list) else []

    def history(self, doc_id: str) -> tuple[int, dict]:
        status, payload = self.web.call(self.c1, "GET", f"/api/documents/{doc_id}/history")
        data = _data(payload)
        return status, data if status == 200 and isinstance(data, dict) else {}

    def flat_key(self, item: Template) -> tuple[str, str]:
        """The key the upload route gave the file: `<prefix><uuid>-name`, found by listing the folder (the listing shows names without the uuid)."""
        folder = f"para/{self.htx}/" + "/".join(item.path.split("/")[:-1]) + "/"
        if folder not in self.folders:
            status, payload = self.web.call(self.c1, "GET", "/api/documents?" + urllib.parse.urlencode({"path": folder}))
            listing = _data(payload)
            if status != 200 or not isinstance(listing, dict):
                return "error", str(status)
            self.folders[folder] = [d for d in listing.get("documents", []) if not d.get("isDir")]
        keys = [d["key"] for d in self.folders[folder] if d.get("name") == item.safe_name]
        return ("ok", keys[0]) if len(keys) == 1 else ("missing" if not keys else "ambiguous", "")

    def level_now(self, doc_id: str) -> str:
        """The classification of a document as the catalogue says now, '' if it cannot be read."""
        status, rows = self.read_catalog(self.c1)
        row = next((r for r in rows if r.get("id") == doc_id), None)
        return row.get("classification", "") if status == 200 and row else ""

    def find_managed(self, item: Template, catalog: list):
        """(row, history, version) of the document that holds this template, or None; ('error', status) on a failed read."""
        for row in catalog:
            if row.get("title") != item.safe_name or row.get("zone") != item.zone or row.get("id") in self.claimed:
                continue
            status, history = self.history(row["id"])
            if status != 200:
                return "error", status
            version = next((v for v in history.get("versions", []) if v.get("sha256") == item.sha256), None)
            if version:
                return row, history, version
        return None

    def second_ready(self) -> bool:
        return bool(self.c2) and not self.second_stopped

    def second_refused(self, item: Template, step: str, status: int, payload: object) -> None:
        route = f"{step} -> {status}"
        if status == 403 and _code(payload) == SELF_APPROVAL:
            self.second_stopped = "same_person"
            self.say("Phiên thứ hai và phiên thứ nhất là cùng một người; cần cookie của một quản lý khác (DXOS_WEB_COOKIE_2). Các mẫu chờ quản lý thứ hai.")
            self.counts["second_wait"] += 1
        elif status == 403:
            self.second_stopped = "denied"
            self.refuse(item, f"{route}: phiên thứ hai không được phép duyệt hoặc công bố (cần tài khoản quản lý của HTX này)")
        else:
            self.refuse(item, route if status else f"{step}: lỗi mạng, không gửi gì thêm cho mẫu này")

    def process(self, item: Template, catalog: list) -> None:
        if item.zone == "ARCHIVES":  # adoptDocument makes an Archives document ARCHIVED and publish refuses it (DOCUMENT_ARCHIVED): not adopted at all
            self.counts["skipped"] += 1
            return self.say(f"{item.path}: bỏ qua: mẫu thuộc khu Lưu trữ, không công bố")
        if self.manifest.get(item.path) != item.sha256:
            return self.refuse(item, "nội dung mẫu không khớp bản đã ghi trong seed-template-manifest.json (mẫu đã bị sửa); không nhận vào")
        found = self.find_managed(item, catalog)
        if found and found[0] == "error":
            return self.failed(item, "GET", "/api/documents/<id>/history", found[1])
        if found:
            row, history, version = found
            self.claimed.add(row["id"])
            doc_id, version_id, review_state = row["id"], version["id"], version["review_state"]
            current = history.get("current_version_id")
            if row.get("state") != "ACTIVE" or (history.get("publications") and not current):
                self.counts["skipped"] += 1
                return self.say(f"Bỏ qua {item.path}: tài liệu đã thu hồi hoặc lưu trữ, không công bố lại")
            if current == version_id:
                if row.get("classification") != "INTERNAL":  # a manager changed the level after the publication: not ours to undo or to count
                    self.counts["skipped"] += 1
                    return self.say(f"{item.path}: mức đã đổi thành {row.get('classification')} sau khi công bố; seed không làm gì")
                self.counts["published"] += 1
                return
            if current:
                self.counts["skipped"] += 1
                return self.say(f"Bỏ qua {item.path}: đã có một phiên bản khác đang hiệu lực, không công bố đè")
        else:
            state, key = self.flat_key(item)
            if state == "error":
                return self.failed(item, "GET", "/api/documents?path=<thư mục>", int(key))
            if state != "ok":
                return self.refuse(item, "chưa thấy tệp phẳng đã tải lên trong thư mục" if state == "missing" else "có hơn một tệp phẳng trùng tên trong thư mục; không đoán")
            status, payload = self.web.call(self.c1, "POST", "/api/documents/adopt", {"key": key})
            adopted = _data(payload)
            if status == 409 and _code(payload) == "ALREADY_ADOPTED":
                earlier = [r["id"] for r in catalog if r.get("title") == item.safe_name and r.get("zone") == item.zone and r.get("id") not in self.claimed]
                return self.refuse(item, "tệp phẳng đã nhận vào tài liệu " + (", ".join(earlier) or "(không thấy trong danh mục)")
                                   + " mà nội dung không khớp mẫu; nếu đó là bản sao bị từ chối ở lần chạy trước thì nó còn là DRAFT hoặc đã bị từ chối, không phải bản mẫu; seed không nhận lại")
            if status != 201 or not isinstance(adopted, dict):
                return self.failed(item, "POST", "/api/documents/adopt", status)
            doc_id, version_id, review_state = adopted["document_id"], adopted["version_id"], adopted["review_state"]
            self.claimed.add(doc_id)
            # The server hashed the copy it made; a label wins over the template match there, so the hash is what proves this is the template.
            h_status, history = self.history(doc_id)
            version = next((v for v in history.get("versions", []) if v.get("id") == version_id), None)
            if h_status != 200:
                return self.failed(item, "GET", f"/api/documents/{doc_id}/history", h_status)
            if not version or version.get("sha256") != item.sha256:
                return self.refuse(item, f"bản sao đã nhận (tài liệu {doc_id}, còn lại ở DRAFT) không khớp mã băm của mẫu (tệp phẳng đã bị sửa); không gửi duyệt")
            if adopted.get("classification") != "INTERNAL":
                return self.refuse(item, f"nhận vào với mức {adopted.get('classification')}, không phải INTERNAL; không gửi duyệt")
        route = f"/api/documents/{doc_id}/versions/{version_id}"
        if found and row.get("classification") != "INTERNAL":  # before any POST on a document the seed has not published
            return self.refuse(item, f"tài liệu {doc_id} có mức {row.get('classification')}, không phải INTERNAL; seed không gửi duyệt, không duyệt, không công bố")
        if review_state == "REJECTED":
            return self.refuse(item, "bản mẫu đã bị từ chối khi duyệt; cần một phiên bản mới, seed không tự làm")
        if review_state == "DRAFT":
            status, payload = self.web.call(self.c1, "POST", route + "/submit")
            if status == 409 and _code(payload) == "SCAN_NOT_CLEAN":
                self.counts["scan_wait"] += 1
                return self.say(f"Chờ quét {item.path}: dxos-scanner chưa quét sạch bản sao; chạy lại sau")
            if status == 409:  # NOT_DRAFT, UPLOAD_NOT_COMPLETED, OBJECT_CHANGED, HASH_MISMATCH: not something a later run fixes
                return self.refuse(item, f"POST {route}/submit -> 409 {_code(payload)}")
            if status != 200:
                return self.failed(item, "POST", route + "/submit", status)
            review_state = "SUBMITTED"
        if not self.second_ready():
            self.counts["second_wait"] += 1
            return
        if review_state == "SUBMITTED":
            if self.level_now(doc_id) != "INTERNAL":
                return self.refuse(item, "mức phân loại của tài liệu không còn là INTERNAL; không duyệt")
            status, payload = self.web.call(self.c2, "POST", route + "/review", {"decision": "APPROVED"})
            if status != 200:
                return self.second_refused(item, f"POST {route}/review", status, payload)
        if self.level_now(doc_id) != "INTERNAL":
            return self.refuse(item, "mức phân loại của tài liệu không còn là INTERNAL; không công bố")
        status, payload = self.web.call(self.c2, "POST", f"/api/documents/{doc_id}/publish", {"version_id": version_id, "expected_current_version_id": None}, {"Idempotency-Key": f"para-seed-{version_id}"})
        if status == 409 and _code(payload) == "SCAN_NOT_CLEAN":
            self.counts["scan_wait"] += 1
            return self.say(f"Chờ quét {item.path}: dxos-scanner chưa quét sạch bản sao; chạy lại sau")
        if status != 200:
            return self.second_refused(item, f"POST /api/documents/{doc_id}/publish", status, payload)
        self.counts["published"] += 1


def publish_templates(htx: str, template_dir: Path, manifest_path: Path, base_url: str, cookie_1: str, cookie_2: str, say: Callable[[str], None] = print) -> int:
    """Exit code: 0 when nothing went wrong (waiting for a second manager or the scanner is not wrong), 1 when a template was refused or a route failed."""
    web = _Web(base_url)
    status, payload = web.call(cookie_1, "GET", "/api/documents/catalog")
    if status == 404:
        return 0  # the lifecycle routes do not exist: the flat copy of the templates is all there is, as before
    catalog = _data(payload)
    if status != 200 or not isinstance(catalog, list):
        say(f"GET /api/documents/catalog -> {status}: không đọc được danh mục tài liệu" if status else "GET /api/documents/catalog: lỗi mạng, không đọc được danh mục tài liệu")
        return 1
    seeder = _Seeder(htx, json.loads(Path(manifest_path).read_text(encoding="utf-8")), web, cookie_1, cookie_2, say)
    for item in template_plan(Path(template_dir)):
        seeder.process(item, catalog)
    counts = seeder.counts
    if counts["scan_wait"]:
        say(f"{counts['scan_wait']} tệp mẫu đang chờ quét (dxos-scanner chưa quét sạch); chạy lại lệnh này sau vài phút, lệnh tiếp tục từ trạng thái hiện tại.")
    if counts["second_wait"] and not seeder.second_stopped:
        say(f"{counts['second_wait']} tệp mẫu đang chờ quản lý thứ hai duyệt và công bố. Chạy lại lệnh này với DXOS_WEB_COOKIE_2 là cookie phiên của một quản lý khác "
            "(không phải người đã chạy lần đầu); lệnh tiếp tục từ trạng thái hiện tại, không tạo thêm gì.")
    say(f"Vòng đời tài liệu: {counts['published']} đã công bố, {counts['second_wait']} chờ quản lý thứ hai, {counts['scan_wait']} chờ quét, {counts['skipped']} bỏ qua, {counts['refused']} bị từ chối")
    return 1 if counts["refused"] else 0


def main(argv: list[str]) -> int:
    """`python3 -I para_publish.py <HTX> <template dir> <manifest>`: the sessions come from DXOS_WEB_COOKIE and DXOS_WEB_COOKIE_2, the address from DXOS_WEB_URL."""
    htx, template_dir, manifest = argv
    return publish_templates(htx, Path(template_dir), Path(manifest), os.environ.get("DXOS_WEB_URL", "http://localhost:3000"),
                             os.environ.get("DXOS_WEB_COOKIE", ""), os.environ.get("DXOS_WEB_COOKIE_2", ""))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

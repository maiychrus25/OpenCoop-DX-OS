# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""`./dxos para seed` with the document lifecycle on: each uploaded template becomes a managed INTERNAL document with one PUBLISHED version.

Only the existing web routes, the same rules as for a person: the first manager's session adopts and submits, a SECOND manager's session
reviews and publishes (the author of a version never reviews or publishes it). No second session: the templates wait at SUBMITTED.
The lifecycle is on when GET /api/documents/catalog answers with a list; its off answer is 404 (the routes do not exist). Cookies are never printed.
"""
import hashlib
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

CATEGORY = {"1-projects": "Projects", "2-areas": "Areas", "3-resources": "Resources", "4-archives": "Archives"}
TYPES = (".md", ".csv")


@dataclass(frozen=True)
class Template:
    path: str  # Resources/<folder>/<name>: the path the manifest and SEED_TEMPLATE_LEVEL know
    key: str  # para/<HTX>/<path>
    name: str
    zone: str
    sha256: str


class _Web:
    def __init__(self, base: str):
        self.base = base.rstrip("/")

    def call(self, cookie: str, method: str, route: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, object]:
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base + route, data=data, method=method, headers={"Cookie": cookie, "Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(request, timeout=60) as res:
                return res.status, _json(res.read())
        except urllib.error.HTTPError as err:
            return err.code, _json(err.read())
        except OSError:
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


def template_plan(htx: str, template_dir: Path) -> list[Template]:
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
                digest = hashlib.sha256((Path(root) / name).read_bytes()).hexdigest()
                plan.append(Template(path, f"para/{htx}/{path}", name, CATEGORY[top].upper(), digest))
    return plan


def publish_templates(htx: str, template_dir: Path, manifest_path: Path, base_url: str, cookie_1: str, cookie_2: str, say: Callable[[str], None] = print) -> int:
    """Exit code: 0 when nothing went wrong (waiting for a second manager is not wrong), 1 when a template was refused or a route failed."""
    web = _Web(base_url)
    status, payload = web.call(cookie_1, "GET", "/api/documents/catalog")
    catalog = _data(payload)
    if status == 404 or (status == 200 and not isinstance(catalog, list)):
        return 0  # lifecycle off: the flat copy of the templates is all there is, as before
    if status != 200:
        say(f"GET /api/documents/catalog -> {status}: không đọc được danh mục tài liệu")
        return 1
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    claimed: set[str] = set()
    counts = {"published": 0, "waiting": 0, "refused": 0}
    state = {"same_person": False}

    def fail(item: Template, why: str, kind: str = "refused") -> None:
        counts[kind] += 1
        say(f"{'Từ chối' if kind == 'refused' else 'Chờ'} {item.path}: {why}")

    def route_error(item: Template, method: str, route: str, status: int) -> None:
        fail(item, f"{method} {route} -> {status}")

    for item in template_plan(htx, template_dir):
        if manifest.get(item.path) != item.sha256:
            fail(item, "nội dung mẫu không khớp bản đã ghi (mẫu đã bị sửa), không nhận vào để tránh mức khác INTERNAL")
            continue
        # Where is this template now? A managed document of that zone and title with a version of the template's sha256.
        found = None
        for row in catalog:
            if row.get("title") != item.name or row.get("zone") != item.zone or row.get("id") in claimed:
                continue
            h_status, history = web.call(cookie_1, "GET", f"/api/documents/{row['id']}/history")
            data = _data(history)
            version = next((v for v in data.get("versions", []) if v.get("sha256") == item.sha256), None) if h_status == 200 and isinstance(data, dict) else None
            if version:
                found = (row, data, version)
                break
        if found:
            row, history, version = found
            claimed.add(row["id"])
            if row.get("classification") != "INTERNAL":
                fail(item, f"tài liệu đã nhận có mức {row.get('classification')}, không phải INTERNAL; seed không công bố")
                continue
            doc_id, version_id, review_state = row["id"], version["id"], version["review_state"]
            published = history.get("current_version_id") == version_id
        else:
            # Before adopting, the flat file in the store must still be the template (adopt would otherwise give it another level).
            u_status, u_payload = web.call(cookie_1, "GET", "/api/documents/url?" + urllib.parse.urlencode({"key": item.key}))
            url = (_data(u_payload) or {}).get("url") if u_status == 200 and isinstance(_data(u_payload), dict) else None
            if url:
                try:
                    with urllib.request.urlopen(url, timeout=60) as res:
                        if hashlib.sha256(res.read()).hexdigest() != item.sha256:
                            fail(item, "tệp phẳng trong kho đã đổi so với mẫu, không nhận vào")
                            continue
                except OSError:
                    pass  # not reachable from here: the level answered by adopt is checked below
            a_status, a_payload = web.call(cookie_1, "POST", "/api/documents/adopt", {"key": item.key})
            if a_status == 409 and _code(a_payload) == "ALREADY_ADOPTED":
                fail(item, "tệp phẳng đã nhận vào một tài liệu có nội dung khác mẫu (đã đổi sau khi nhận); seed không nhận lại")
                continue
            adopted = _data(a_payload)
            if a_status != 201 or not isinstance(adopted, dict):
                route_error(item, "POST", "/api/documents/adopt", a_status)
                continue
            if adopted.get("classification") != "INTERNAL":
                fail(item, f"nhận vào với mức {adopted.get('classification')}, không phải INTERNAL; seed không gửi duyệt")
                continue
            doc_id, version_id, review_state, published = adopted["document_id"], adopted["version_id"], adopted["review_state"], False
            claimed.add(doc_id)
        route = f"/api/documents/{doc_id}/versions/{version_id}"
        if published:
            counts["published"] += 1
            continue
        if review_state == "REJECTED":
            fail(item, "bản mẫu đã bị từ chối khi duyệt; cần một phiên bản mới, seed không tự làm")
            continue
        if review_state == "DRAFT":
            s_status, s_payload = web.call(cookie_1, "POST", route + "/submit")
            if s_status == 409:
                fail(item, f"POST {route}/submit -> 409 (chưa quét sạch hoặc chưa hoàn tất); chạy lại sau", "waiting")
                continue
            if s_status != 200:
                route_error(item, "POST", route + "/submit", s_status)
                continue
            review_state = "SUBMITTED"
        if not cookie_2 or state["same_person"]:
            counts["waiting"] += 1
            continue
        if review_state == "SUBMITTED":
            r_status, r_payload = web.call(cookie_2, "POST", route + "/review", {"decision": "APPROVED"})
            if r_status == 403:
                state["same_person"] = True  # the same answer for every template: no retry loop
                say("Phiên thứ hai và phiên thứ nhất là cùng một người; cần cookie của một quản lý khác (DXOS_WEB_COOKIE_2). Các mẫu giữ ở SUBMITTED.")
                counts["waiting"] += 1
                continue
            if r_status != 200:
                route_error(item, "POST", route + "/review", r_status)
                continue
        p_status, p_payload = web.call(cookie_2, "POST", f"/api/documents/{doc_id}/publish", {"version_id": version_id, "expected_current_version_id": None}, {"Idempotency-Key": f"para-seed-{version_id}"})
        if p_status == 403:
            state["same_person"] = True
            say("Phiên thứ hai và phiên thứ nhất là cùng một người; cần cookie của một quản lý khác (DXOS_WEB_COOKIE_2). Các mẫu giữ ở APPROVED.")
            counts["waiting"] += 1
            continue
        if p_status != 200:
            route_error(item, "POST", f"/api/documents/{doc_id}/publish", p_status)
            continue
        counts["published"] += 1

    if counts["waiting"] and not state["same_person"]:
        say(f"{counts['waiting']} tệp mẫu đang chờ quản lý thứ hai duyệt và công bố. Chạy lại lệnh này với DXOS_WEB_COOKIE_2 là cookie phiên của một quản lý khác "
            "(không phải người đã chạy lần đầu); lệnh tiếp tục từ trạng thái hiện tại, không tạo thêm gì.")
    say(f"Vòng đời tài liệu: {counts['published']} đã công bố, {counts['waiting']} đang chờ, {counts['refused']} bị từ chối")
    return 1 if counts["refused"] else 0


def main(argv: list[str]) -> int:
    """`python -m dxos_cli.para_publish <HTX> <template dir> <manifest>`: the sessions come from DXOS_WEB_COOKIE and DXOS_WEB_COOKIE_2, the address from DXOS_WEB_URL."""
    htx, template_dir, manifest = argv
    return publish_templates(htx, Path(template_dir), Path(manifest), os.environ.get("DXOS_WEB_URL", "http://localhost:3000"),
                             os.environ.get("DXOS_WEB_COOKIE", ""), os.environ.get("DXOS_WEB_COOKIE_2", ""))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

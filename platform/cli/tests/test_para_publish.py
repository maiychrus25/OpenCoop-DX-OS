# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""`para seed` with the document lifecycle on: adopt, submit (first manager), review and publish (second manager), against a stub of the web API."""
import hashlib
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import pytest

from dxos_cli.para_publish import publish_templates

COOKIE_1, COOKIE_2, COOKIE_SAME = "session=first-manager", "session=second-manager", "session=first-manager-again"
USERS = {COOKIE_1: "u1", COOKIE_2: "u2", COOKIE_SAME: "u1"}
FILES = {"3-resources/tea/a.md": "# A\n", "3-resources/tea/b.csv": "x,y\n1,2\n", "2-areas/law/c.md": "# C\n"}
KEYS = {"3-resources/tea/a.md": "Resources/tea/a.md", "3-resources/tea/b.csv": "Resources/tea/b.csv", "2-areas/law/c.md": "Areas/law/c.md"}
sha = lambda text: hashlib.sha256(text.encode()).hexdigest()


class Stub:
    """Just enough of the lifecycle routes: the rules are the real ones (author never reviews or publishes), the data is in memory."""

    def __init__(self, lifecycle=True):
        self.lifecycle = lifecycle
        self.requests = []  # (method, route)
        self.docs = {}  # id -> {title, zone, classification, current, versions: [..]}
        self.flat = {f"para/TC/{KEYS[rel]}": text for rel, text in FILES.items()}
        self.adopted_level = {}  # flat key -> level to answer (default INTERNAL)
        self.fail = {}  # (method, route suffix) -> status
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def send(self, status, payload=None, raw=None):
                body = raw if raw is not None else json.dumps(payload or {}).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def handle_any(self, method):
                url = urlparse(self.path)
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length)) if length else {}
                if url.path.startswith("/blob/"):
                    return self.send(200, raw=server.flat[unquote(url.path[6:])].encode())
                server.requests.append((method, url.path + ("?key" if url.query else "")))
                return server.route(self, method, url, body)

            def do_GET(self):
                self.handle_any("GET")

            def do_POST(self):
                self.handle_any("POST")

        self.http = HTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.http.server_port}"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def close(self):
        self.http.shutdown()
        self.http.server_close()

    def route(self, h, method, url, body):
        user = USERS.get(h.headers.get("Cookie"))
        if not self.lifecycle:
            return h.send(404, {"error": {"code": "NOT_FOUND"}})
        for (m, suffix), status in self.fail.items():
            if m == method and url.path.endswith(suffix):
                return h.send(status, {"error": {"code": "BOOM"}})
        parts = url.path.strip("/").split("/")  # api documents <id> ...
        if method == "GET" and url.path == "/api/documents/catalog":
            return h.send(200, {"data": [{"id": i, "title": d["title"], "zone": d["zone"], "classification": d["classification"]} for i, d in self.docs.items()]})
        if method == "GET" and url.path == "/api/documents/url":
            return h.send(200, {"data": {"url": f"{self.base}/blob/{parse_qs(url.query)['key'][0]}"}})
        if method == "POST" and url.path == "/api/documents/adopt":
            key = body["key"]
            if any(d["from"] == key for d in self.docs.values()):
                return h.send(409, {"error": {"code": "ALREADY_ADOPTED"}})
            doc_id, vid = str(uuid.uuid4()), str(uuid.uuid4())
            level = self.adopted_level.get(key, "INTERNAL")
            self.docs[doc_id] = {"title": key.rsplit("/", 1)[1], "zone": key.split("/")[2].upper(), "classification": level, "from": key, "current": None,
                                 "versions": [{"id": vid, "review_state": "DRAFT", "created_by_id": user, "sha256": sha(self.flat[key])}]}
            return h.send(201, {"data": {"document_id": doc_id, "version_id": vid, "version_no": 1, "classification": level, "review_state": "DRAFT"}})
        doc = self.docs.get(parts[2]) if len(parts) > 3 else None
        if method == "GET" and parts[-1] == "history" and doc is not None:
            return h.send(200, {"data": {"document_id": parts[2], "current_version_id": doc["current"], "publications": [], "versions": doc["versions"]}})
        if method == "POST" and parts[-1] == "submit":
            version = next(v for v in doc["versions"] if v["id"] == parts[4])
            if version["created_by_id"] != user:
                return h.send(403, {"error": {"code": "FORBIDDEN"}})
            version["review_state"] = "SUBMITTED"
            return h.send(200, {"data": {"version_id": parts[4], "review_state": "SUBMITTED"}})
        if method == "POST" and parts[-1] == "review":
            version = next(v for v in doc["versions"] if v["id"] == parts[4])
            if version["created_by_id"] == user:
                return h.send(403, {"error": {"code": "SELF_APPROVAL_FORBIDDEN"}})
            version["review_state"] = body["decision"]
            return h.send(200, {"data": {"version_id": parts[4], "review_state": body["decision"]}})
        if method == "POST" and parts[-1] == "publish":
            version = next(v for v in doc["versions"] if v["id"] == body["version_id"])
            if version["created_by_id"] == user:
                return h.send(403, {"error": {"code": "SELF_APPROVAL_FORBIDDEN"}})
            if version["review_state"] != "APPROVED":
                return h.send(409, {"error": {"code": "VERSION_NOT_APPROVED"}})
            assert len(h.headers["Idempotency-Key"]) >= 8 and body["expected_current_version_id"] is None
            doc["current"] = version["id"]
            return h.send(200, {"data": {"document_id": parts[2], "version_id": version["id"], "version_no": 1, "action": "PUBLISH", "replayed": False}})
        return h.send(500, {})

    def posts(self):
        return [route for method, route in self.requests if method == "POST"]

    def count(self, suffix):
        return sum(route.endswith(suffix) for route in self.posts())

    def states(self):
        return sorted(("PUBLISHED" if d["current"] == d["versions"][0]["id"] else d["versions"][0]["review_state"]) for d in self.docs.values())


@pytest.fixture
def stub():
    s = Stub()
    yield s
    s.close()


@pytest.fixture
def templates(tmp_path):
    for rel, text in FILES.items():
        (tmp_path / "t" / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / "t" / rel).write_text(text, encoding="utf-8")
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps({KEYS[rel]: sha(text) for rel, text in FILES.items()}))
    return tmp_path / "t", manifest


def seed(stub, templates, cookie_2=COOKIE_2):
    lines = []
    code = publish_templates("TC", templates[0], templates[1], stub.base, COOKIE_1, cookie_2, say=lines.append)
    return code, lines


def test_two_sessions_end_every_template_published(stub, templates):
    code, lines = seed(stub, templates)
    assert code == 0 and stub.states() == ["PUBLISHED"] * 3
    assert all(doc["classification"] == "INTERNAL" for doc in stub.docs.values())
    for route in ("/api/documents/adopt", "submit", "review", "publish"):
        assert stub.count(route) == 3
    assert not any("first-manager" in line or "second-manager" in line for line in lines)


def test_without_a_second_session_each_template_stops_at_submitted_and_says_how_to_finish(stub, templates):
    code, lines = seed(stub, templates, cookie_2="")
    assert code == 0 and stub.states() == ["SUBMITTED"] * 3
    assert stub.count("review") == 0 and stub.count("publish") == 0
    text = "\n".join(lines)
    assert "3 tệp mẫu đang chờ quản lý thứ hai" in text and "DXOS_WEB_COOKIE_2" in text


def test_a_second_run_creates_nothing_new_and_carries_on_from_the_state_it_is_in(stub, templates):
    seed(stub, templates, cookie_2="")
    code, _ = seed(stub, templates)
    assert code == 0 and stub.states() == ["PUBLISHED"] * 3 and stub.count("/adopt") == 3
    before = len(stub.posts())
    code, lines = seed(stub, templates)
    assert code == 0 and len(stub.posts()) == before and len(stub.docs) == 3
    assert "3 đã công bố" in "\n".join(lines)


@pytest.mark.parametrize("state", ["DRAFT", "SUBMITTED", "APPROVED"])
def test_a_template_in_any_state_is_carried_on_without_adopting_again(stub, templates, state):
    seed(stub, templates, cookie_2="")  # adopted and submitted by the first manager
    for doc in stub.docs.values():
        doc["versions"][0]["review_state"] = state
    assert seed(stub, templates)[0] == 0
    assert stub.states() == ["PUBLISHED"] * 3 and stub.count("/adopt") == 3


def test_with_the_lifecycle_off_only_the_probe_is_sent(stub, templates):
    stub.lifecycle = False
    code, lines = seed(stub, templates)
    assert code == 0 and stub.requests == [("GET", "/api/documents/catalog")] and lines == []


def test_the_same_person_as_second_session_is_refused_once_and_nothing_is_retried(stub, templates):
    code, lines = seed(stub, templates, cookie_2=COOKIE_SAME)
    assert code == 0 and stub.states() == ["SUBMITTED"] * 3
    assert stub.count("/review") == 1
    assert "cùng một người" in "\n".join(lines)


def test_a_template_edited_since_the_manifest_is_refused_and_never_adopted(stub, templates):
    (templates[0] / "3-resources/tea/a.md").write_text("# A changed\n", encoding="utf-8")
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 2 and "Resources/tea/a.md" in "\n".join(lines)
    assert "para/TC/Resources/tea/a.md" not in [d["from"] for d in stub.docs.values()]


def test_a_flat_file_that_changed_in_the_store_is_refused_before_adopting(stub, templates):
    stub.flat["para/TC/Resources/tea/a.md"] = "# somebody edited this\n"
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 2
    assert "đã đổi" in "\n".join(lines)


def test_a_flat_file_changed_after_adoption_is_reported_not_adopted_again(stub, templates):
    seed(stub, templates)
    doc = next(d for d in stub.docs.values() if d["from"] == "para/TC/Resources/tea/a.md")
    doc["versions"][0]["sha256"] = sha("# older\n")
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 3 and "đã nhận" in "\n".join(lines)


def test_an_adopt_that_is_not_internal_is_refused_and_not_submitted(stub, templates):
    stub.adopted_level["para/TC/Resources/tea/a.md"] = "PUBLIC"
    code, lines = seed(stub, templates)
    assert code == 1 and stub.states().count("PUBLISHED") == 2
    assert "INTERNAL" in "\n".join(lines)
    assert stub.count("submit") == 2


def test_an_error_prints_the_route_and_the_status_only(stub, templates):
    stub.fail[("POST", "submit")] = 500
    code, lines = seed(stub, templates)
    text = "\n".join(lines)
    assert code == 1 and "POST /api/documents/" in text and "500" in text
    assert "first-manager" not in text and "second-manager" not in text and "BOOM" not in text


def test_the_dxos_script_runs_the_lifecycle_step_after_the_upload_and_never_on_a_dry_run():
    from pathlib import Path

    text = (Path(__file__).resolve().parents[3] / "dxos").read_text(encoding="utf-8")
    start = text.index("para_seed() {")
    body = text[start:text.index("\n}\n", start)]
    assert body.index("\nPY\n") < body.index("dxos_cli.para_publish")
    assert '[ -n "$dry" ] || PYTHONPATH=' in body

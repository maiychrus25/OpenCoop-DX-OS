# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""`para seed` with the document lifecycle on: adopt, submit (first manager), review and publish (second manager), against a stub of the web API.

The stub answers what the real routes answer (generate-document-upload-url.usecase.ts, minio-document.adapter.ts listDocuments,
document-lifecycle.service.ts, withErrorHandler.ts): uploaded keys are `<prefix><uuid>-name` and listed without the uuid, adopt stats the key
(404 when it is missing) and takes the level from the label, then the seed match, then CONFIDENTIAL; submit and publish need a clean scan; review and
publish are manager-only and never for the author; publish needs the expected current version; a withdrawn document is not ACTIVE.
"""
import ast
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from dxos_cli.para_publish import publish_templates

COOKIE_1, COOKIE_2, COOKIE_SAME, COOKIE_OFFICER = "session=first-manager", "session=second-manager", "session=first-manager-again", "session=an-officer"
USERS = {COOKIE_1: ("u1", "manager"), COOKIE_2: ("u2", "manager"), COOKIE_SAME: ("u1", "manager"), COOKIE_OFFICER: ("u3", "officer")}
FILES = {"3-resources/tea/a.md": "# A\n", "3-resources/tea/b.csv": "x,y\n1,2\n", "2-areas/law/c.md": "# C\n"}
PATHS = {"3-resources/tea/a.md": "Resources/tea/a.md", "3-resources/tea/b.csv": "Resources/tea/b.csv", "2-areas/law/c.md": "Areas/law/c.md"}
A_KEY = "para/TC/Resources/tea/"
sha = lambda text: hashlib.sha256(text.encode()).hexdigest()
UUID_PREFIX = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(?=.)")


class Stub:
    def __init__(self):
        self.lifecycle = True
        self.catalog_answer = None  # (status, body) to answer the catalogue with instead
        self.requests = []  # (method, route)
        self.docs = {}  # id -> {title, zone, state, classification, from, current, publications, versions}
        self.flat = {}  # flat key -> text
        for rel, text in FILES.items():
            folder, name = PATHS[rel].rsplit("/", 1)
            self.flat[f"para/TC/{folder}/{uuid.uuid4()}-{name}"] = text
        self.labels = {}  # flat key -> label
        self.copy_sha = {}  # flat key -> sha256 the copy gets, when it should differ from the content
        self.scan = "clean"
        self.fail = {}  # (method, route suffix) -> (status, code)
        self.drop = set()  # (method, route suffix): the connection is closed without an answer
        self.redirect_catalog_to = None
        self.after = {}  # route suffix -> callback(doc) run after that route succeeded
        self.seed_hashes = {PATHS[rel]: sha(text) for rel, text in FILES.items()}
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def send(self, status, payload=None, headers=None):
                body = json.dumps(payload or {}).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(body)))
                for key, value in (headers or {}).items():
                    self.send_header(key, value)
                self.end_headers()
                self.wfile.write(body)

            def handle_any(self, method):
                url = urlparse(self.path)
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length)) if length else {}
                server.requests.append((method, url.path + ("?path" if url.query else "")))
                if any(method == m and url.path.endswith(suffix) for m, suffix in server.drop):
                    self.connection.close()
                    return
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

    def withdraw(self, doc_id):
        doc = self.docs[doc_id]
        doc.update(current=None, state="WITHDRAWN")
        doc["publications"].append({"action": "WITHDRAW"})

    def route(self, h, method, url, body):
        user, role = USERS.get(h.headers.get("Cookie"), (None, None))
        if not self.lifecycle and url.path != "/api/documents":
            return h.send(404, {"error": {"code": "NOT_FOUND"}})
        for (m, suffix), (status, code) in self.fail.items():
            if m == method and url.path.endswith(suffix):
                return h.send(status, {"error": {"code": code}})
        parts = url.path.strip("/").split("/")  # api documents <id> versions <vid> <step>
        if method == "GET" and url.path == "/api/documents":
            prefix = parse_qs(url.query)["path"][0]
            names = [{"name": UUID_PREFIX.sub("", key[len(prefix):]), "key": key, "size": 1, "isDir": False} for key in self.flat if key.startswith(prefix) and "/" not in key[len(prefix):]]
            return h.send(200, {"data": {"documents": names, "count": len(names)}})
        if method == "GET" and url.path == "/api/documents/catalog":
            if self.redirect_catalog_to:
                return h.send(302, headers={"Location": self.redirect_catalog_to})
            if self.catalog_answer:
                return h.send(*self.catalog_answer)
            rows = [{"id": i, "title": d["title"], "zone": d["zone"], "state": d["state"], "classification": d["classification"],
                     "current_version": {"id": d["current"]} if d["current"] else None} for i, d in self.docs.items()]
            return h.send(200, {"data": rows})
        if method == "POST" and url.path == "/api/documents/adopt":
            key = body["key"]
            if key not in self.flat:  # store.stat finds nothing
                return h.send(404, {"error": {"code": "NOT_FOUND"}})
            if any(d["from"] == key for d in self.docs.values()):
                return h.send(409, {"error": {"code": "ALREADY_ADOPTED"}})
            seed_path = "/".join(key[len("para/TC/"):].split("/")[:-1] + [UUID_PREFIX.sub("", key.rsplit("/", 1)[1])])  # what seedPathOf gives
            copy_sha = self.copy_sha.get(key, sha(self.flat[key]))
            level = self.labels.get(key) or ("INTERNAL" if self.seed_hashes.get(seed_path) == copy_sha else "CONFIDENTIAL")
            doc_id, vid = str(uuid.uuid4()), str(uuid.uuid4())
            self.docs[doc_id] = {"title": UUID_PREFIX.sub("", key.rsplit("/", 1)[1]), "zone": key.split("/")[2].upper(), "state": "ARCHIVED" if key.split("/")[2] == "Archives" else "ACTIVE", "classification": level, "from": key, "current": None, "publications": [],
                                 "versions": [{"id": vid, "review_state": "DRAFT", "created_by_id": user, "sha256": copy_sha}]}
            return h.send(201, {"data": {"document_id": doc_id, "version_id": vid, "version_no": 1, "classification": level, "review_state": "DRAFT"}})
        doc = self.docs.get(parts[2]) if len(parts) > 3 else None
        if doc is None:
            return h.send(404, {"error": {"code": "NOT_FOUND"}})
        step = parts[-1]
        if method == "GET" and step == "history":
            return h.send(200, {"data": {"document_id": parts[2], "current_version_id": doc["current"], "publications": doc["publications"], "versions": doc["versions"]}})
        if method == "POST" and step == "submit":
            version = next(v for v in doc["versions"] if v["id"] == parts[4])
            if version["created_by_id"] != user:
                return h.send(403, {"error": {"code": "FORBIDDEN"}})
            if version["review_state"] != "DRAFT":
                return h.send(409, {"error": {"code": "NOT_DRAFT"}})
            if self.scan != "clean":
                return h.send(409, {"error": {"code": "SCAN_NOT_CLEAN"}})
            version["review_state"] = "SUBMITTED"
        elif method == "POST" and step == "review":
            version = next(v for v in doc["versions"] if v["id"] == parts[4])
            if role != "manager":
                return h.send(403, {"error": {"code": "FORBIDDEN"}})
            if version["created_by_id"] == user:
                return h.send(403, {"error": {"code": "SELF_APPROVAL_FORBIDDEN"}})
            if version["review_state"] != "SUBMITTED":
                return h.send(409, {"error": {"code": "NOT_SUBMITTED"}})
            version["review_state"] = body["decision"]
        elif method == "POST" and step == "publish":
            version = next(v for v in doc["versions"] if v["id"] == body["version_id"])
            if role != "manager":
                return h.send(403, {"error": {"code": "FORBIDDEN"}})
            if version["created_by_id"] == user:
                return h.send(403, {"error": {"code": "SELF_APPROVAL_FORBIDDEN"}})
            if version["review_state"] != "APPROVED":
                return h.send(409, {"error": {"code": "VERSION_NOT_APPROVED"}})
            if body["expected_current_version_id"] != doc["current"]:
                return h.send(409, {"error": {"code": "STALE_EXPECTED_VERSION"}})
            if self.scan != "clean":
                return h.send(409, {"error": {"code": "SCAN_NOT_CLEAN"}})
            if doc["state"] == "ARCHIVED":  # adoptDocument made it ARCHIVED, applyPublication refuses it
                return h.send(409, {"error": {"code": "DOCUMENT_ARCHIVED"}})
            assert len(h.headers["Idempotency-Key"]) >= 8
            doc.update(current=version["id"], state="ACTIVE")
            doc["publications"].append({"action": "PUBLISH"})
        else:
            return h.send(500, {})
        if step in self.after:
            self.after[step](doc)
        return h.send(200, {"data": {"document_id": parts[2], "action": step}})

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
    manifest.write_text(json.dumps({PATHS[rel]: sha(text) for rel, text in FILES.items()}))
    return tmp_path / "t", manifest


def seed(stub, templates, cookie_2=COOKIE_2, cookie_1=COOKIE_1, base=None):
    lines = []
    code = publish_templates("TC", templates[0], templates[1], base or stub.base, cookie_1, cookie_2, say=lines.append)
    return code, lines


def only_flat(stub, name):
    return next(key for key in stub.flat if key.endswith(f"-{name}"))


# ---- the flow -------------------------------------------------------------------------------------------------------------------------------------

def test_two_sessions_end_every_template_published_with_the_uuid_keys_the_upload_route_made(stub, templates):
    code, lines = seed(stub, templates)
    assert code == 0 and stub.states() == ["PUBLISHED"] * 3
    assert sorted(d["from"] for d in stub.docs.values()) == sorted(stub.flat)  # adopt got `<prefix><uuid>-name`, never the raw name
    assert all(UUID_PREFIX.search(d["from"].rsplit("/", 1)[1]) for d in stub.docs.values())
    for route in ("/api/documents/adopt", "submit", "review", "publish"):
        assert stub.count(route) == 3
    assert not any("first-manager" in line or "second-manager" in line for line in lines)


def test_a_flat_file_that_is_not_in_the_listing_is_refused_and_two_with_the_same_name_are_not_guessed(stub, templates):
    del stub.flat[only_flat(stub, "a.md")]
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 2 and "chưa thấy tệp phẳng" in "\n".join(lines)


def test_two_flat_files_with_the_same_display_name_are_a_refusal_not_a_guess(stub, templates):
    stub.flat[f"{A_KEY}{uuid.uuid4()}-b.csv"] = "x,y\n1,2\n"  # a second upload of b.csv under another uuid
    code, lines = seed(stub, templates)
    assert code == 1 and "hơn một tệp phẳng trùng tên" in "\n".join(lines)
    assert not any(d["from"].endswith("-b.csv") for d in stub.docs.values())


def test_without_a_second_session_each_template_stops_at_submitted_and_says_how_to_finish(stub, templates):
    code, lines = seed(stub, templates, cookie_2="")
    assert code == 0 and stub.states() == ["SUBMITTED"] * 3
    assert stub.count("review") == 0 and stub.count("publish") == 0
    text = "\n".join(lines)
    assert "3 tệp mẫu đang chờ quản lý thứ hai" in text and "DXOS_WEB_COOKIE_2" in text and "Chờ quét" not in text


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
    seed(stub, templates, cookie_2="")
    for doc in stub.docs.values():
        doc["versions"][0]["review_state"] = state
    assert seed(stub, templates)[0] == 0
    assert stub.states() == ["PUBLISHED"] * 3 and stub.count("/adopt") == 3


def test_the_same_person_as_second_session_is_refused_once_and_nothing_is_retried(stub, templates):
    code, lines = seed(stub, templates, cookie_2=COOKIE_SAME)
    assert code == 0 and stub.states() == ["SUBMITTED"] * 3 and stub.count("/review") == 1
    assert "cùng một người" in "\n".join(lines)


def test_a_second_session_that_is_not_a_manager_is_a_refusal_not_a_same_person_message(stub, templates):
    code, lines = seed(stub, templates, cookie_2=COOKIE_OFFICER)
    text = "\n".join(lines)
    assert code == 1 and stub.count("/review") == 1 and "cùng một người" not in text and "không được phép" in text and "-> 403" in text


def test_an_archives_template_is_left_out_entirely_with_one_line_and_does_not_change_the_exit_code(stub, templates):
    (templates[0] / "4-archives/old").mkdir(parents=True)
    (templates[0] / "4-archives/old/d.md").write_text("# D\n", encoding="utf-8")
    manifest = json.loads(templates[1].read_text())
    manifest["Archives/old/d.md"] = sha("# D\n")
    templates[1].write_text(json.dumps(manifest))
    stub.flat[f"para/TC/Archives/old/{uuid.uuid4()}-d.md"] = "# D\n"
    code, lines = seed(stub, templates)
    text = "\n".join(lines)
    assert code == 0 and stub.states() == ["PUBLISHED"] * 3 and stub.count("/adopt") == 3
    assert text.count("bỏ qua: mẫu thuộc khu Lưu trữ, không công bố") == 1 and "Archives/old/d.md" in text and "3 đã công bố" in text and "chờ" not in text.replace("chờ quản lý thứ hai, 0 chờ quét", "")


def test_a_found_document_that_is_not_internal_is_refused_before_any_post_on_a_rerun(stub, templates):
    stub.labels[only_flat(stub, "a.md")] = "PUBLIC"
    assert seed(stub, templates, cookie_2="")[0] == 1  # run 1: adopt answers PUBLIC, nothing is submitted for it
    submits = stub.count("submit")
    posts = len(stub.posts())
    code, lines = seed(stub, templates, cookie_2="")  # run 2: found in the catalogue, still PUBLIC
    assert code == 1 and stub.count("submit") == submits == 2 and len(stub.posts()) == posts and "INTERNAL" in "\n".join(lines)


def test_a_published_document_whose_level_was_changed_afterwards_is_skipped_with_no_post_and_exit_0(stub, templates):
    seed(stub, templates)
    changed = next(d for d in stub.docs.values() if d["title"] == "a.md")
    changed["classification"] = "CONFIDENTIAL"  # a manager legitimately raised it after the publication
    posts = len(stub.posts())
    code, lines = seed(stub, templates)
    text = "\n".join(lines)
    assert code == 0 and len(stub.posts()) == posts and "Resources/tea/a.md: mức đã đổi thành CONFIDENTIAL sau khi công bố; seed không làm gì" in text
    assert "2 đã công bố" in text and "1 bỏ qua" in text


def test_a_hash_refusal_names_the_draft_it_leaves_and_later_runs_say_it_is_that_earlier_copy(stub, templates):
    stub.flat[only_flat(stub, "a.md")] = "# somebody edited this\n"
    _, first = seed(stub, templates)
    draft = next(i for i, d in stub.docs.items() if d["title"] == "a.md")
    assert draft in "\n".join(first) and "DRAFT" in "\n".join(first)
    code, second = seed(stub, templates)
    text = "\n".join(second)
    assert code == 1 and draft in text and "lần chạy trước" in text and "DRAFT hoặc đã bị từ chối" in text and "đã đổi sau khi nhận" not in text and stub.count("/adopt") == 4


# ---- the lifecycle is off, or the probe fails ---------------------------------------------------------------------------------------------------

def test_with_the_lifecycle_off_only_the_probe_is_sent(stub, templates):
    stub.lifecycle = False
    code, lines = seed(stub, templates)
    assert code == 0 and stub.requests == [("GET", "/api/documents/catalog")] and lines == []


@pytest.mark.parametrize("answer", [(200, {"data": {"documents": []}}), (401, {"error": {"code": "UNAUTHORIZED"}}), (403, {"error": {"code": "FORBIDDEN"}}), (500, {})])
def test_anything_but_404_or_the_list_is_an_error_not_an_off_switch(stub, templates, answer):
    stub.catalog_answer = answer
    code, lines = seed(stub, templates)
    assert code == 1 and "không đọc được danh mục" in "\n".join(lines) and stub.posts() == []


def test_a_network_error_on_the_probe_is_an_error(stub, templates):
    closed = Stub()
    base = closed.base
    closed.close()
    code, lines = seed(stub, templates, base=base)
    assert code == 1 and "lỗi mạng" in "\n".join(lines)


# ---- what is adopted must be the template ------------------------------------------------------------------------------------------------------

def test_a_template_edited_since_the_manifest_is_refused_and_never_adopted(stub, templates):
    (templates[0] / "3-resources/tea/a.md").write_text("# A changed\n", encoding="utf-8")
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 2 and "Resources/tea/a.md" in "\n".join(lines)


def test_an_edited_flat_file_is_refused_by_the_hash_of_the_adopted_copy_and_nothing_is_submitted(stub, templates):
    stub.flat[only_flat(stub, "a.md")] = "# somebody edited this\n"
    code, lines = seed(stub, templates)
    assert code == 1 and stub.count("submit") == 2 and "mã băm" in "\n".join(lines)
    assert next(d for d in stub.docs.values() if d["title"] == "a.md")["versions"][0]["review_state"] == "DRAFT"


def test_a_label_wins_over_the_seed_match_but_the_hash_check_still_refuses_an_edited_labelled_file(stub, templates):
    key = only_flat(stub, "a.md")
    stub.flat[key] = "# edited but labelled INTERNAL\n"
    stub.labels[key] = "INTERNAL"  # adopt answers INTERNAL because of the label, not because of the template
    code, lines = seed(stub, templates)
    assert code == 1 and stub.states().count("PUBLISHED") == 2 and stub.count("submit") == 2 and "mã băm" in "\n".join(lines)


def test_a_copy_whose_server_side_hash_differs_is_refused(stub, templates):
    stub.copy_sha[only_flat(stub, "a.md")] = sha("# not the template\n")
    code, _ = seed(stub, templates)
    assert code == 1 and stub.count("submit") == 2


def test_a_labelled_template_that_is_not_internal_is_refused_and_not_submitted(stub, templates):
    stub.labels[only_flat(stub, "a.md")] = "PUBLIC"
    code, lines = seed(stub, templates)
    assert code == 1 and stub.count("submit") == 2 and "INTERNAL" in "\n".join(lines)


def test_a_flat_file_changed_after_adoption_is_reported_not_adopted_again(stub, templates):
    seed(stub, templates)
    next(d for d in stub.docs.values() if d["title"] == "a.md")["versions"][0]["sha256"] = sha("# older\n")
    code, lines = seed(stub, templates)
    assert code == 1 and len(stub.docs) == 3 and "đã nhận" in "\n".join(lines)


def test_a_document_raised_above_internal_is_not_reviewed_or_published(stub, templates):
    stub.after["submit"] = lambda doc: doc.update(classification="CONFIDENTIAL")  # raised right after the submit, before the review
    code, lines = seed(stub, templates)
    assert code == 1 and stub.count("review") == 0 and stub.count("publish") == 0 and "không còn là INTERNAL" in "\n".join(lines)
    stub.after.clear()
    for doc in stub.docs.values():
        doc["classification"] = "INTERNAL"
    stub.after["review"] = lambda doc: doc.update(classification="CONFIDENTIAL")  # raised between review and publish
    code, lines = seed(stub, templates)
    assert code == 1 and stub.count("publish") == 0 and "không công bố" in "\n".join(lines)


# ---- scan, withdrawal, errors ----------------------------------------------------------------------------------------------------------------

def test_a_template_the_scanner_has_not_cleared_waits_and_says_so_apart_from_the_second_manager(stub, templates):
    stub.scan = "pending"
    code, lines = seed(stub, templates)
    text = "\n".join(lines)
    assert code == 0 and stub.states() == ["DRAFT"] * 3 and "3 tệp mẫu đang chờ quét" in text and "chờ quản lý thứ hai duyệt" not in text
    stub.scan = "clean"
    assert seed(stub, templates)[0] == 0 and stub.states() == ["PUBLISHED"] * 3 and stub.count("/adopt") == 3


def test_a_scan_that_is_pending_at_publish_waits_too(stub, templates):
    stub.after["review"] = lambda doc: setattr(stub, "scan", "pending")
    code, lines = seed(stub, templates)
    assert code == 0 and stub.count("publish") == 1 and "chờ quét" in "\n".join(lines) and "PUBLISHED" not in stub.states()


@pytest.mark.parametrize("code_", ["OBJECT_CHANGED", "HASH_MISMATCH", "NOT_DRAFT", "UPLOAD_NOT_COMPLETED"])
def test_any_other_409_at_submit_is_a_refusal_with_exit_1(stub, templates, code_):
    stub.fail[("POST", "submit")] = (409, code_)
    code, lines = seed(stub, templates)
    assert code == 1 and code_ in "\n".join(lines) and "Chờ quét" not in "\n".join(lines)


def test_a_document_withdrawn_after_publication_is_not_published_again(stub, templates):
    seed(stub, templates)
    withdrawn = next(i for i, d in stub.docs.items() if d["title"] == "a.md")
    stub.withdraw(withdrawn)
    before = stub.count("publish")
    code, lines = seed(stub, templates)
    assert code == 0 and stub.count("publish") == before and stub.docs[withdrawn]["current"] is None and stub.docs[withdrawn]["state"] == "WITHDRAWN"
    assert "đã thu hồi" in "\n".join(lines) and "2 đã công bố" in "\n".join(lines)


def test_a_network_error_while_looking_for_a_document_is_an_error_and_sends_nothing_more_for_it(stub, templates):
    seed(stub, templates, cookie_2="")
    adopts = stub.count("/adopt")
    stub.drop.add(("GET", "history"))
    code, lines = seed(stub, templates)
    assert code == 1 and "lỗi mạng" in "\n".join(lines) and stub.count("/adopt") == adopts and "đã đổi sau khi nhận" not in "\n".join(lines)


def test_a_redirect_is_an_error_and_the_cookie_never_follows_it_to_another_origin(stub, templates):
    evil = Stub()
    stub.redirect_catalog_to = evil.base + "/steal"
    code, lines = seed(stub, templates)
    evil.close()
    assert code == 1 and "-> 302" in "\n".join(lines) and evil.requests == []


def test_an_error_prints_the_route_and_the_status_only(stub, templates):
    stub.fail[("POST", "submit")] = (500, "BOOM")
    code, lines = seed(stub, templates)
    text = "\n".join(lines)
    assert code == 1 and "POST /api/documents/" in text and "500" in text
    assert "first-manager" not in text and "second-manager" not in text and "BOOM" not in text


# ---- Python 3.9 and the way the script runs ---------------------------------------------------------------------------------------------------------

MODULE = Path(__file__).resolve().parents[1] / "dxos_cli" / "para_publish.py"


def test_the_module_has_no_syntax_newer_than_python_3_9_and_defers_its_annotations():
    source = MODULE.read_text(encoding="utf-8")
    ast.parse(source, feature_version=(3, 9))
    assert "from __future__ import annotations" in source  # `dict | None` is evaluated at def time on 3.9 without it
    assert not any(isinstance(node, ast.Match) for node in ast.walk(ast.parse(source)))


@pytest.mark.skipif(not os.path.exists("/usr/bin/python3") or subprocess.run(["/usr/bin/python3", "-c", "import sys; raise SystemExit(sys.version_info >= (3, 10))"]).returncode != 0, reason="no Python 3.9 interpreter here")
def test_the_module_imports_and_runs_on_the_system_python_3_9(stub, templates):
    run = subprocess.run(["/usr/bin/python3", "-I", str(MODULE), "TC", str(templates[0]), str(templates[1])], capture_output=True, text=True,
                         env={"DXOS_WEB_URL": stub.base, "DXOS_WEB_COOKIE": COOKIE_1, "DXOS_WEB_COOKIE_2": COOKIE_2})
    assert run.returncode == 0, run.stderr
    assert stub.states() == ["PUBLISHED"] * 3


def test_the_module_runs_isolated_as_a_script_with_the_path_given_explicitly(stub, templates):
    run = subprocess.run([sys.executable, "-I", str(MODULE), "TC", str(templates[0]), str(templates[1])], capture_output=True, text=True,
                         env={"DXOS_WEB_URL": stub.base, "DXOS_WEB_COOKIE": COOKIE_1, "DXOS_WEB_COOKIE_2": COOKIE_2})
    assert run.returncode == 0, run.stderr
    assert stub.states() == ["PUBLISHED"] * 3


def test_the_dxos_script_runs_the_lifecycle_step_after_the_upload_isolated_and_never_on_a_dry_run():
    text = (Path(__file__).resolve().parents[3] / "dxos").read_text(encoding="utf-8")
    start = text.index("para_seed() {")
    body = text[start:text.index("\n}\n", start)]
    assert body.index("\nPY\n") < body.index("para_publish.py")
    assert '[ -n "$dry" ] || python3 -I "$ROOT/platform/cli/dxos_cli/para_publish.py"' in body and "PYTHONPATH" not in body
    assert body.index('echo "[DRY-RUN]') < body.index("python3 -I -") and '[ -z "$dry" ] || echo' in body

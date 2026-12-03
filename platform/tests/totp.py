#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""One-time code (RFC 6238, HMAC-SHA1, 6 digits, 30 s) of the dev realm's fixed TOTP secret, for the smoke scripts' password grants.

The managers, accountants and platform admins of the dev realm have an OTP credential (W3-24), and Keycloak's direct grant flow then
asks for `totp`. The secret is a test fixture read from docker/keycloak/realm-agrimarket.json; the production realm has none.
Usage: totp.py   prints the code for now.
"""
import hashlib
import hmac
import json
import struct
import sys
import time
from pathlib import Path

REALM = Path(__file__).resolve().parents[2] / "docker/keycloak/realm-agrimarket.json"


def code(key: bytes, at: float, digits: int = 6, period: int = 30) -> str:
    mac = hmac.new(key, struct.pack(">Q", int(at // period)), hashlib.sha1).digest()
    offset = mac[-1] & 0x0F
    return str((struct.unpack(">I", mac[offset:offset + 4])[0] & 0x7FFFFFFF) % 10**digits).zfill(digits)


def dev_key() -> bytes:
    users = json.loads(REALM.read_text(encoding="utf-8"))["users"]
    otp = next(c for u in users if u["username"] == "manager_tc" for c in u["credentials"] if c["type"] == "otp")
    return json.loads(otp["secretData"])["value"].encode()


if __name__ == "__main__":
    sys.stdout.write(code(dev_key(), time.time()) + "\n")

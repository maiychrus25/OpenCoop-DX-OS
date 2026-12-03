# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The smoke scripts' one-time code helper follows RFC 6238."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import totp  # noqa: E402


def test_rfc_6238_sha1_vectors():
    # Appendix B of RFC 6238 (SHA-1, the 8-digit values cut to their last 6 digits).
    key = b"12345678901234567890"
    assert totp.code(key, 59) == "287082"
    assert totp.code(key, 1111111109) == "081804"
    assert totp.code(key, 2000000000) == "279037"


def test_the_dev_fixture_is_readable_and_stable_within_a_period():
    key = totp.dev_key()
    assert key and totp.code(key, 30) == totp.code(key, 59)

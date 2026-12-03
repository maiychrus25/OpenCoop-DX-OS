# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Masks personal data in prompts before an external provider sees them (spec §8.3)."""
import re
from typing import Sequence

from .base import LLMMessage

MASK = "[đã ẩn]"
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# Word boundaries keep ids (cuids, UUID segments) and other tokens with digits in them intact.
PHONE_RE = re.compile(r"(?<![\w-])(?:\+84|0)[ .]?\d(?:[ .]?\d){8,9}(?![\w-])")
ID_NUMBER_RE = re.compile(r"(?<![\w-])(?:\d{9}|\d{12})(?![\w-])")
# shortcut: only digits right after the account word; widen when real notes show other forms
# Account digits only right after an account word.
ACCOUNT_RE = re.compile(r"(?i)(\b(?:stk|số tài khoản|số tk|tài khoản|account|tk)\b\s*[:.]?\s*)(\d(?:[ ]?\d){5,18})(?!\d)")
# Latitude first, four or more decimals on both numbers.
COORDINATE_RE = re.compile(r"(?<![\d.,])-?\d{1,2}\.\d{4,}\s*[,;]\s*-?\d{2,3}\.\d{4,}(?![\d.]|\s*(?:kg|đ|vnd|%))", re.IGNORECASE)


def redact_text(text: str) -> str:
    """Replace e-mail addresses, Vietnamese phone numbers, 9- or 12-digit identity numbers, account numbers after an account word and latitude-longitude pairs."""
    text = EMAIL_RE.sub(MASK, text)
    text = PHONE_RE.sub(MASK, text)
    text = ID_NUMBER_RE.sub(MASK, text)
    text = ACCOUNT_RE.sub(lambda m: m.group(1) + MASK, text)
    return COORDINATE_RE.sub(MASK, text)


def redact_messages(messages: Sequence[LLMMessage]) -> list[LLMMessage]:
    return [LLMMessage(role=msg.role, content=redact_text(msg.content)) for msg in messages]

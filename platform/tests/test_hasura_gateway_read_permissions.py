# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Pins the Hasura filters behind the gateway reads that the routes guard with auth() only (H-1 allowlist): staff read their own cooperative, a farmer only its own rows."""
from pathlib import Path

import yaml

TABLES = Path(__file__).resolve().parents[2] / "platform/hasura/metadata/databases/default/tables"
# The house form: a token with no htx_code (the claim defaults to "") must never match a cooperative whose code is empty.
HTX = {"_and": [{"htx_code": {"_eq": "X-Hasura-Htx-Code"}}, {"htx_code": {"_neq": ""}}]}
OWN = {"keycloak_user_id": {"_eq": "X-Hasura-User-Id"}}


def permissions(stem):
    doc = yaml.safe_load((TABLES / f"{stem}.yaml").read_text(encoding="utf-8"))
    return {p["role"]: p["permission"] for p in doc.get("select_permissions", [])}


def test_gateway_reads_are_scoped_to_the_cooperative_for_staff():
    expected = {
        "app_tea_lots": {"htx_profile": HTX},
        "app_tea_parcels": {"household": {"htx_profile": HTX}},
        "core_households": {"htx_profile": HTX},
        "app_tea_journal_entries": {"parcel": {"household": {"htx_profile": HTX}}},
        "app_tea_disease_reports": {"household": {"htx_profile": HTX}},
    }
    for stem, filter_ in expected.items():
        perms = permissions(stem)
        for role in ("officer", "manager"):
            assert perms[role]["filter"] == filter_, (stem, role)


def test_gateway_reads_give_a_farmer_only_its_own_rows():
    expected = {
        "app_tea_lots": {"lot_parcels": {"parcel": {"household": OWN}}},
        "app_tea_parcels": {"household": OWN},
        "core_households": OWN,
        "app_tea_journal_entries": {"parcel": {"household": OWN}},
        "app_tea_disease_reports": {"household": OWN},
    }
    for stem, filter_ in expected.items():
        assert permissions(stem)["farmer"]["filter"] == filter_, stem

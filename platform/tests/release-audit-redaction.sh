#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
# Release Acceptance W3-07b (release gate matrix row 8, product path): what audit.events holds after the household writes of
# apps/web/tests/e2e/release/release-audit.spec.ts (create, phone and address change, bank account), which must have run first.
# Prints "PASS <name>" or "FAIL <name>" per check and exits non-zero on any FAIL. Only booleans and counts are read, never row contents.
# Run from the repo root with docker/.env.local present and OPENTEA_IMAGE_PREFIX / OPENTEA_VERSION exported.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

[ -f docker/.env.local ] || { echo "docker/.env.local is missing"; exit 1; }
COMPOSE="docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml"
FAILED=0
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1${2:+ ($2)}"; FAILED=1; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "unexpected value"; fi; }
sql() { $COMPOSE exec -T postgres psql -U agrimarket -d agrimarket -v ON_ERROR_STOP=1 -At -c "$1"; }

# Fixed fake values of the spec (keep in step with release-audit.spec.ts).
NAME='Probe Household 146'
RAW_VALUES=('0900000145' '0900000146' '145 Probe Street, Release Gate' '146 Probe Street, Release Gate' '1460000000146' 'PROBE ACCOUNT 146')

# The household is found by its name in the INSERT event (the name is not a redacted field), so an empty trail finds nothing and fails.
HID="$(sql "SELECT row_id FROM audit.events WHERE table_name = 'households' AND op = 'INSERT' AND new_data ->> 'name' = '$NAME'")"
case "$HID" in
  ''|*[!0-9A-Za-z-]*) bad "the probe household has exactly one INSERT event in audit.events" "none or several"; echo "Release audit redaction: FAILED"; exit 1;;
  *) ok "the probe household has exactly one INSERT event in audit.events";;
esac

check "the probe household has the events INSERT, UPDATE, UPDATE and no others" \
  "$(sql "SELECT string_agg(op, ',' ORDER BY id) FROM audit.events WHERE table_name = 'households' AND row_id = '$HID'")" "INSERT,UPDATE,UPDATE"
check "the household row holds the raw phone, address and bank account (the product stored them)" \
  "$(sql "SELECT count(*) FROM core.households WHERE id = '$HID' AND phone = '0900000146' AND address = '146 Probe Street, Release Gate' AND bank_bin = '970436' AND bank_account = '1460000000146' AND bank_account_name = 'PROBE ACCOUNT 146'")" 1

# One boolean per event. A personal field is '<redacted>' when it has a value and JSON null when it has none; _redacted_changed
# exists on UPDATE only and lists the personal fields that changed, in the order of the trigger's own field list (03-audit-triggers.sql), not in table order.
NULL5="w -> 'bank_bin' = 'null'::jsonb AND w -> 'bank_account' = 'null'::jsonb AND w -> 'bank_account_name' = 'null'::jsonb"
RED2="w ->> 'phone' = '<redacted>' AND w ->> 'address' = '<redacted>'"
flags="$(sql "WITH e AS (
    SELECT row_number() OVER (ORDER BY id) AS n, old_data AS o, new_data AS w FROM audit.events WHERE table_name = 'households' AND row_id = '$HID')
  SELECT
    coalesce((SELECT o IS NULL AND $RED2 AND $NULL5 AND NOT w ? '_redacted_changed' FROM e WHERE n = 1), false),
    coalesce((SELECT o ->> 'phone' = '<redacted>' AND o ->> 'address' = '<redacted>' AND $RED2 AND $NULL5
                     AND o -> 'bank_bin' = 'null'::jsonb AND w -> '_redacted_changed' = '[\"phone\",\"address\"]'::jsonb FROM e WHERE n = 2), false),
    coalesce((SELECT o ->> 'phone' = '<redacted>' AND o ->> 'address' = '<redacted>' AND o -> 'bank_account' = 'null'::jsonb AND $RED2
                     AND w ->> 'bank_bin' = '<redacted>' AND w ->> 'bank_account' = '<redacted>' AND w ->> 'bank_account_name' = '<redacted>'
                     AND w -> '_redacted_changed' = '[\"bank_bin\",\"bank_account\",\"bank_account_name\"]'::jsonb FROM e WHERE n = 3), false)" | tr '|' ' ')"
read -r f1 f2 f3 <<<"$flags"
check "INSERT: phone and address are <redacted>, bank fields stay null, no _redacted_changed" "$f1" t
check "UPDATE of phone and address: both images <redacted>, _redacted_changed is exactly [phone, address]" "$f2" t
check "UPDATE of the bank account: old bank null, new bank fields <redacted>, _redacted_changed is exactly [bank_bin, bank_account, bank_account_name]" "$f3" t

i=0
for raw in "${RAW_VALUES[@]}"; do
  # strpos, not LIKE: the values hold no wildcard, but a plain substring test needs no escaping.
  n="$(sql "SELECT count(*) FROM audit.events WHERE strpos(concat_ws(' ', source, table_name, op, row_id, actor, old_data::text, new_data::text), '$raw') > 0")"
  check "no audit.events row holds a raw probe value (value $((++i)) of ${#RAW_VALUES[@]})" "$n" 0
done

chain="$(sql "SELECT checked > 0, first_bad_id IS NULL FROM audit.verify_chain()")"
check "audit.verify_chain() checked events and reports no bad row" "$chain" "t|t"

if [ "$FAILED" = 0 ]; then echo "Release audit redaction: all checks passed"; else echo "Release audit redaction: FAILED"; fi
exit "$FAILED"

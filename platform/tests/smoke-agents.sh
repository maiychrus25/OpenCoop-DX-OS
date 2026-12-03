#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
# M4 agents (field-watch, disease-watch, harvest-ready, bulletin) for TC: one open proposal of each kind, the two
# approvals through Telegram (harvest and household notice), and test 32 (an agent-written note_vi is refused).
# Sourced by smoke-agentic.sh after smoke-llm.sh; it does not run on its own. It adds no PASS line to make
# platform-smoke, so smoke-apps.sh keeps its count.
echo "[agents]"
source platform/tests/lib-telegram.sh

M4_T0=$(psql_app "select now()")
M4_PAIR="pc_tc_1"   # the disease cluster: three reports on one parcel, so the distance is 0 whatever the centroids are
M4_READY="pc_tc_2"  # the ready parcel for harvest-ready
M4_READY_STATUS=$(psql_app "select status from parcels where id='$M4_READY'")
M4_READY_APPROVED_AT=$(psql_app "select coalesce(harvest_approved_at::text, '') from parcels where id='$M4_READY'")
# The two-HTX fixture gives pc_tc_1 no centroid, and disease-watch ignores reports on a parcel it cannot place (contract
# C6), so the cluster parcel gets one inside the TC area for this smoke; the previous values come back at cleanup.
M4_PAIR_CENTROID=$(psql_app "select coalesce(centroid_lat::text, '') || ',' || coalesce(centroid_lng::text, '') from parcels where id='$M4_PAIR'")
M4_BULLETIN_PROVIDER=$(psql_app "select provider from platform.agent_settings where htx_code='TC' and agent='bulletin'")
M4_REVIEW_PROVIDER=$(psql_app "select provider from platform.agent_settings where htx_code='TC' and agent='journal-review'")
M4_AGENTS="'field-watch','disease-watch','harvest-ready','bulletin'"

m4_cleanup() {
  psql_app "update parcels set centroid_lat=nullif('${M4_PAIR_CENTROID%%,*}','')::float8, centroid_lng=nullif('${M4_PAIR_CENTROID#*,}','')::float8 where id='$M4_PAIR'" >/dev/null 2>&1 || true
  local rows="select id from platform.agent_proposals where htx_code='TC' and created_at >= '$M4_T0' and agent in ($M4_AGENTS)"
  psql_app "delete from platform.telegram_conversations where proposal_id in ($rows)" >/dev/null 2>&1 || true
  psql_app "delete from platform.telegram_outbox where proposal_id in ($rows) or (chat_id=$TG_OWNER and created_at >= '$M4_T0')" >/dev/null 2>&1 || true
  psql_app "delete from platform.telegram_links where telegram_user_id=$TG_OWNER" >/dev/null 2>&1 || true
  psql_app "delete from platform.telegram_link_codes where code_hash='${TG_HASH:-none}'" >/dev/null 2>&1 || true
  telegram_relay_down >/dev/null 2>&1 || true
  psql_app "delete from platform.agent_proposals where id in ($rows)" >/dev/null 2>&1 || true
  psql_app "delete from platform.agent_runs where htx_code='TC' and started_at >= '$M4_T0' and agent in ($M4_AGENTS)" >/dev/null 2>&1 || true
  psql_app "delete from notifications where created_at >= '$M4_T0' and recipient_id=(select keycloak_user_id from households where id='hh_tc_1')" >/dev/null 2>&1 || true
  psql_app "delete from telemetry.sensor_readings where htx_code='TC' and ingested_at >= '$M4_T0' and parcel_code='P-TC-001'" >/dev/null 2>&1 || true
  psql_app "delete from disease_reports where id like 'dr_smoke_m4_%'" >/dev/null 2>&1 || true
  psql_app "delete from parcel_crop_cycles where id='pcc_smoke_m4_tc_2'" >/dev/null 2>&1 || true
  [ -n "${M4_READY_STATUS:-}" ] && psql_app "update parcels set status='$M4_READY_STATUS', harvest_approved_at=nullif('$M4_READY_APPROVED_AT','')::timestamptz where id='$M4_READY'" >/dev/null 2>&1 || true
  psql_app "delete from market_data where source='SMOKE_M4'" >/dev/null 2>&1 || true
  if [ -n "${M4_REVIEW_PROVIDER:-}" ]; then
    psql_app "update platform.agent_settings set provider='$M4_REVIEW_PROVIDER' where htx_code='TC' and agent='journal-review'" >/dev/null 2>&1 || true
  fi
  if [ -n "${M4_BULLETIN_PROVIDER:-}" ]; then
    psql_app "update platform.agent_settings set provider='$M4_BULLETIN_PROVIDER' where htx_code='TC' and agent='bulletin'" >/dev/null 2>&1 || true
  else
    psql_app "delete from platform.agent_settings where htx_code='TC' and agent='bulletin'" >/dev/null 2>&1 || true
  fi
}
# The EXIT trap of smoke-llm stays in place: this one runs first, then its cleanup.
trap 'm4_cleanup; llm_cleanup' EXIT

# The agent stays stopped until Telegram is linked: a cycle of the running one after the clean slate files the warnings
# with no message to the manager, and the restarted agent then dedupes them (main CI 2026-11-25).
$COMPOSE stop dxos-agent >/dev/null

# Clean slate: the agent has run the four M4 agents on the CI data through the earlier smokes, and their 24-hour repeat
# window would dedupe today's warnings (CI 2026-11-25). Their TC proposals go first, with the messages that reference them.
M4_OLD="select id from platform.agent_proposals where htx_code='TC' and agent in ($M4_AGENTS)"
psql_app "delete from platform.telegram_outbox where proposal_id in ($M4_OLD)" >/dev/null
psql_app "delete from platform.telegram_conversations where proposal_id in ($M4_OLD)" >/dev/null
psql_app "delete from platform.agent_proposals where htx_code='TC' and agent in ($M4_AGENTS)" >/dev/null

psql_app "update parcels set centroid_lat = coalesce(centroid_lat, 21.58), centroid_lng = coalesce(centroid_lng, 105.77) where id='$M4_PAIR'" >/dev/null
# Seeds: a sensor silent for 8 h, three helopeltis reports on one cooperative parcel, one ready TC parcel, two market rows.
psql_app "insert into telemetry.sensor_readings (htx_code, parcel_code, sensor, ts, value) values
  ('TC', 'P-TC-001', 'soil_moisture', now() - interval '8 hours', 41.5) on conflict do nothing" >/dev/null
psql_app "insert into disease_reports (id, parcel_id, household_id, detected_by_id, detection_date, photo_url, photo_minio_key, ai_disease_name, ai_confidence, status, updated_at) values
  ('dr_smoke_m4_1', '$M4_PAIR', 'hh_tc_1', 'smoke-m4', now(), 'smoke/m4.jpg', 'smoke/m4.jpg', 'helopeltis', 0.9, 'PENDING', now()),
  ('dr_smoke_m4_2', '$M4_PAIR', 'hh_tc_1', 'smoke-m4', now(), 'smoke/m4.jpg', 'smoke/m4.jpg', 'helopeltis', 0.9, 'PENDING', now()),
  ('dr_smoke_m4_3', '$M4_PAIR', 'hh_tc_1', 'smoke-m4', now(), 'smoke/m4.jpg', 'smoke/m4.jpg', 'helopeltis', 0.9, 'PENDING', now())
  on conflict (id) do nothing" >/dev/null
psql_app "update parcels set status='TENDING' where id='$M4_READY'" >/dev/null
psql_app "insert into parcel_crop_cycles (id, parcel_id, season, sowed_at, estimated_harvest_date, created_at) values
  ('pcc_smoke_m4_tc_2', '$M4_READY', 'Smoke M4', now() - interval '90 days', now() + interval '1 day', now())
  on conflict (id) do nothing" >/dev/null
psql_app "insert into market_data (id, source, commodity, metric, value, unit, period, fetched_at) values
  (gen_random_uuid(), 'SMOKE_M4', 'Tea', 'export_price', 3.2, 'USD/kg', 'smoke-m4-1', now()),
  (gen_random_uuid(), 'SMOKE_M4', 'Tea', 'export_price', 3.1, 'USD/kg', 'smoke-m4-2', now())
  on conflict do nothing" >/dev/null
# The agents run for every cooperative with credentials (like A1), so only the bulletin provider is set here.
psql_app "insert into platform.agent_settings (htx_code, agent, provider) values ('TC', 'bulletin', 'anthropic')
  on conflict (htx_code, agent) do update set provider = 'anthropic'" >/dev/null
# A1 runs first in each cycle: on the stub too, so a slow CPU Ollama in CI cannot hold the M4 agents past the waits below.
psql_app "update platform.agent_settings set provider = 'anthropic' where htx_code='TC' and agent='journal-review'" >/dev/null

# Telegram first, so every proposal the restarted agents file is queued to the linked manager with signed buttons.
telegram_relay_up
telegram_link_owner
wait_stub "any(x['method'] == 'sendMessage' and x['params'].get('chat_id') == $TG_OWNER for x in c)" \
  && pass "manager's Telegram account linked before the M4 agents run" || fail "no welcome message after /start within 60 s (M4)"
assert_eq "$(psql_app "select count(*) from platform.telegram_links where telegram_user_id=$TG_OWNER and user_id='$TG_SUB' and unlinked_at is null")" "1" "M4 link stored for the owner's Telegram account"

# The M3 stub is the bulletin provider; llm_stub brings it up, and the agent restarts with the fake key and the stub URL.
llm_stub up
DXOS_EXTERNAL_LLM=true ANTHROPIC_API_KEY="$LLM_KEY" ANTHROPIC_API_BASE="http://llm-test-stub:8082" $COMPOSE up -d --no-deps --force-recreate dxos-agent >/dev/null

# One open proposal of each kind. The disease inspection and the household notice both come from the disease cluster.
for kind in notification.internal notification.households disease.inspection harvest.approve bulletin.publish; do
  wait_psql "select exists(select 1 from platform.agent_proposals where htx_code='TC' and kind='$kind' and status='proposed' and created_at >= '$M4_T0')" "t" 75 \
    && pass "agent files an open $kind proposal for TC (M4)" \
    || fail "no open $kind proposal for TC within 150 s"
done

# Test 32 end to end: an agent-written note_vi in a household message is refused with INVALID_PAYLOAD (a 400).
M4_RUN=$(psql_app "select id from platform.agent_runs where htx_code='TC' and agent='field-watch' order by started_at desc limit 1")
[ -n "$M4_RUN" ] || fail "no field-watch run for TC to attach the test 32 proposal to"
M4_AT=$(client_token TC)
[ -n "$M4_AT" ] || fail "agent token for TC is empty (test 32)"
$COMPOSE exec -T web node -e '
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

async function main() {
  const [token, runId] = process.argv.slice(1);
  const res = await fetch("http://apisix:9081/api/internal/agent/proposals", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({
      run_id: runId, agent: "field-watch", kind: "notification.households",
      payload: { template: "dry_soil", slots: { parcel_codes: ["P-TC-001"], value_pct: 20, threshold_pct: 35 },
        subjects: ["dry_soil:2026-11-25"], note_vi: "Lời nhắn do agent viết" },
      reason_vi: "Kiểm thử test 32",
      evidence: { rows: [], sha256: crypto.createHash("sha256").update("[]", "utf8").digest("hex") },
    }),
  });
  const body = await res.json().catch(() => ({}));
  assert.equal(res.status, 400, "an agent note_vi must return 400");
  // withErrorHandler answers every ValidationError as code VALIDATION_ERROR with the reason in message.
  assert.equal(body?.error?.code, "VALIDATION_ERROR", "the refusal must be a validation error");
  assert.equal(body?.error?.message, "INVALID_PAYLOAD", "the refusal must be INVALID_PAYLOAD");
}
main().catch((err) => { console.error(err); process.exit(1); });
' "$M4_AT" "$M4_RUN" && pass "agent-written note_vi in a household message is refused (test 32 end to end)" \
  || fail "test 32: agent-written note_vi was not refused with 400 INVALID_PAYLOAD"

# Approvals through Telegram: the signed approve button of the proposal, pressed by the linked owner, runs the decision.
approve_by_telegram() {  # <label> <proposal id>
  local data=""
  for _ in $(seq 1 45); do data="$(telegram_approve_data_for "$2" 2>/dev/null)" && [ -n "$data" ] && break; sleep 2; done
  [ -n "$data" ] || fail "$1: no approve button for the proposal within 90 s"
  tg_callback "$TG_OWNER" "$TG_OWNER" private "$data" "cq-m4-$1"
  wait_psql "select status from platform.agent_proposals where id='$2'" "executed" 45 \
    && pass "$1 approved from Telegram and executed" || fail "$1 proposal not executed after the Telegram approval"
}

# The seeded parcel's proposal and the disease cluster's warning: the CI data can hold other due parcels and other warnings.
HARVEST_ID=$(psql_app "select id from platform.agent_proposals where htx_code='TC' and kind='harvest.approve' and status='proposed' and created_at >= '$M4_T0' and payload->>'parcel_id' = '$M4_READY' order by created_at desc limit 1")
NOTICE_ID=$(psql_app "select id from platform.agent_proposals where htx_code='TC' and kind='notification.households' and status='proposed' and created_at >= '$M4_T0' and payload->>'template' = 'disease_nearby' and payload->'slots'->'parcel_codes' ? 'P-TC-001' order by created_at desc limit 1")
[ -n "$HARVEST_ID" ] && [ -n "$NOTICE_ID" ] || fail "no open harvest or household proposal to approve"

approve_by_telegram harvest "$HARVEST_ID"
assert_eq "$(psql_app "select status from parcels where id='$M4_READY'")" "HARVEST_APPROVED" "the ready parcel is HARVEST_APPROVED after the Telegram approval"

approve_by_telegram households "$NOTICE_ID"
wait_psql "select exists(select 1 from notifications where created_at >= '$M4_T0' and recipient_id=(select keycloak_user_id from households where id='hh_tc_1'))" "t" 45 \
  && pass "the household of the seeded parcel gets a notification row" \
  || fail "no notification row for the household of pc_tc_1 after the approval"

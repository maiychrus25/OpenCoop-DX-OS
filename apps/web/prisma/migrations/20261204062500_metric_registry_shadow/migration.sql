-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Metric registry, shadow (WP16-03, first part; Wave 4): core.metric_definitions and core.metric_observations, with the twelve definitions of
-- WP16-02 (ten version 1 and two deprecated legacy formulas). Additive: no existing table is altered, and nothing in the app writes
-- these tables yet (the MetricReader reads live). Both tables are append-only by their own triggers. Only metric_definitions gets the
-- row audit trigger (its owner and change note stay editable, so the change needs a history); metric_observations does not (it
-- cannot change, and auditing it would copy every stored number into the audit log).
--
-- Rollback (the tables are new, nothing else refers to them):
--   BEGIN;
--   DROP TABLE core.metric_observations;
--   DROP TABLE core.metric_definitions;
--   DROP FUNCTION core.metric_observations_refuse_change();
--   DROP FUNCTION core.metric_definitions_guard();
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204062500_metric_registry_shadow';
--   COMMIT;
-- After a rollback to the previous release, its init scripts restore the older audit.capture_row(), and an owner or change-note edit on
-- core.metric_definitions then fails with "no field id" until the newer init scripts run again; nothing else writes that table.
BEGIN;

-- CreateTable
CREATE TABLE "core"."metric_definitions" (
    "metric_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "window_kind" TEXT NOT NULL,
    "aggregation" TEXT NOT NULL,
    "formula_ref" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "owner_role" TEXT NOT NULL,
    "min_coverage" DECIMAL(5,4),
    "applicability" TEXT NOT NULL,
    "change_note" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_definitions_pkey" PRIMARY KEY ("metric_id","version")
);

-- CreateTable
CREATE TABLE "core"."metric_observations" (
    "id" TEXT NOT NULL,
    "htx_profile_id" TEXT NOT NULL,
    "metric_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "scope_key" TEXT NOT NULL,
    "period_from" TIMESTAMPTZ(3) NOT NULL,
    "period_to" TIMESTAMPTZ(3) NOT NULL,
    "as_of" TIMESTAMPTZ(3) NOT NULL,
    "published_by" TEXT NOT NULL,
    "value" DECIMAL,
    "numerator" DECIMAL,
    "denominator" DECIMAL,
    "state" TEXT NOT NULL,
    "data_status" TEXT NOT NULL,
    "detail" JSONB,
    "quality" JSONB,
    "source_ref" JSONB,
    "source_hash" TEXT NOT NULL,
    "supersedes_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_observations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "metric_observations_htx_profile_id_metric_id_as_of_idx" ON "core"."metric_observations"("htx_profile_id", "metric_id", "as_of");

-- CreateIndex
CREATE UNIQUE INDEX "metric_observations_key" ON "core"."metric_observations"("htx_profile_id", "metric_id", "version", "scope_key", "period_from", "period_to", "as_of");

-- AddForeignKey
ALTER TABLE "core"."metric_observations" ADD CONSTRAINT "metric_observations_htx_profile_id_fkey" FOREIGN KEY ("htx_profile_id") REFERENCES "core"."htx_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."metric_observations" ADD CONSTRAINT "metric_observations_metric_id_version_fkey" FOREIGN KEY ("metric_id", "version") REFERENCES "core"."metric_definitions"("metric_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."metric_observations" ADD CONSTRAINT "metric_observations_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "core"."metric_observations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The database refuses what the app would refuse.
ALTER TABLE "core"."metric_definitions" ADD CONSTRAINT "metric_definitions_check" CHECK (
  "version" >= 1 AND "status" IN ('active', 'deprecated', 'retired') AND ("min_coverage" IS NULL OR "min_coverage" BETWEEN 0 AND 1));
ALTER TABLE "core"."metric_observations" ADD CONSTRAINT "metric_observations_check" CHECK (
  "version" >= 1 AND "scope_key" <> '' AND "source_hash" <> '' AND "period_from" <= "period_to"
  AND "state" IN ('ok', 'missing', 'error', 'na')
  -- Principle 9: every stored number says whether it is real, synthetic or without enough evidence (DataProvenance).
  AND "data_status" IN ('real', 'synthetic', 'insufficient_evidence')
  -- A value exists exactly when the state is ok: missing, error and na never carry a 0.
  AND (("state" = 'ok') = ("value" IS NOT NULL)));

-- A definition never changes (WP16-02 7.1) except what 7.1 leaves free: the status (forward only: active, deprecated, retired),
-- the owner and the change note (the owners are still to be named). Any other column is the formula, so it needs a new version.
-- An UPDATE that changes nothing is allowed. No delete.
CREATE FUNCTION core.metric_definitions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rank_old int;
  rank_new int;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'metric_definitions is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'owner_role' - 'change_note') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'owner_role' - 'change_note') THEN
    RAISE EXCEPTION 'metric_definitions: only status, owner_role and change_note may change (%, version %)', OLD.metric_id, OLD.version USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    rank_old := array_position(ARRAY['active', 'deprecated', 'retired'], OLD.status);
    rank_new := array_position(ARRAY['active', 'deprecated', 'retired'], NEW.status);
    IF rank_new <= rank_old THEN
      RAISE EXCEPTION 'metric_definitions: status moves forward only (% to %)', OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER metric_definitions_guard BEFORE UPDATE OR DELETE ON "core"."metric_definitions"
  FOR EACH ROW EXECUTE FUNCTION core.metric_definitions_guard();
CREATE TRIGGER metric_definitions_no_truncate BEFORE TRUNCATE ON "core"."metric_definitions"
  FOR EACH STATEMENT EXECUTE FUNCTION core.metric_definitions_guard();

-- A published observation never changes: a correction is a new row that names the old one in supersedes_id.
CREATE FUNCTION core.metric_observations_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'metric_observations is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER metric_observations_append_only BEFORE UPDATE OR DELETE ON "core"."metric_observations"
  FOR EACH ROW EXECUTE FUNCTION core.metric_observations_refuse_change();
CREATE TRIGGER metric_observations_no_truncate BEFORE TRUNCATE ON "core"."metric_observations"
  FOR EACH STATEMENT EXECUTE FUNCTION core.metric_observations_refuse_change();

INSERT INTO "core"."metric_definitions"
  ("metric_id", "version", "status", "unit", "window_kind", "aggregation", "formula_ref", "source", "owner_role", "min_coverage", "applicability", "change_note", "valid_from")
VALUES
  ('leaf.net_kg', 1, 'active', 'kg', 'window', 'sum', 'MetricReader:leaf.net_kg', '{"table":"app_tea.fresh_leaf_tickets","columns":["net_kg","status","weighed_at","htx_profile_id"],"filter":"status = VALID","axis":"weighed_at"}'::jsonb, 'purchasing_key_user', NULL, 'always', 'Same figure as the director board leaf block.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('leaf.amount_vnd', 1, 'active', 'VND', 'window', 'sum', 'MetricReader:leaf.amount_vnd', '{"table":"app_tea.fresh_leaf_tickets","columns":["amount_vnd","status","weighed_at","htx_profile_id"],"filter":"status = VALID","axis":"weighed_at"}'::jsonb, 'accountant', NULL, 'always', 'Same figure as the director board leaf block.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('ticket.void_rate', 1, 'active', 'ratio', 'window', 'ratio', 'MetricReader:ticket.void_rate', '{"table":"app_tea.fresh_leaf_tickets","columns":["status","weighed_at","htx_profile_id"],"numerator":"status = VOIDED","denominator":"all tickets","axis":"weighed_at"}'::jsonb, 'qa_data', NULL, 'always', 'No ticket in the window is missing, never 0.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('payable.closed_unpaid_vnd', 1, 'active', 'VND', 'instant', 'sum', 'MetricReader:payable.closed_unpaid_vnd', '{"table":"app_tea.member_settlements","columns":["payable_vnd","paid_at"],"filter":"payable_vnd > 0 AND paid_at IS NULL, period CLOSED"}'::jsonb, 'accountant', NULL, 'always', 'Same figure as the unpaid_lines_vnd of the director board.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('payable.open_total_vnd', 1, 'active', 'VND', 'instant', 'sum', 'domain/metrics/formulas:openPayable', '{"tables":["app_tea.fresh_leaf_tickets","app_tea.input_advances","app_tea.member_ledger_entries","app_tea.member_settlements"],"rule":"closed unpaid + settleHousehold per household with an open slip"}'::jsonb, 'accountant', NULL, 'always', 'settleHousehold per household, so it equals what a closing would pay now. Differs from payable.board_sum_legacy@1 when a household has an old debt or ledger balance, or advances above its leaf money.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('settlement.period_total_vnd', 1, 'active', 'VND', 'period', 'sum', 'MetricReader:settlement.period_total_vnd', '{"table":"app_tea.member_settlements","columns":["payable_vnd","paid_at"],"filter":"period CLOSED"}'::jsonb, 'accountant', NULL, 'always', 'The stored lines are the original; the registry reads and never recomputes them.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('settlement.close_to_paid_hours', 1, 'active', 'hours', 'period', 'median_p90', 'MetricReader:settlement.close_to_paid_hours', '{"table":"app_tea.member_settlements","columns":["paid_at"],"axis":"settlement_periods.closed_at"}'::jsonb, 'ba', NULL, 'always', 'Unpaid lines are censored, not interpolated.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('settlement.line_first_pass_rate', 1, 'active', 'ratio', 'period', 'ratio', 'MetricReader:settlement.line_first_pass_rate', '{"tables":["app_tea.member_settlements","app_tea.fresh_leaf_tickets","app_tea.member_ledger_entries"],"rule":"WP24-01 conditions b, c, d"}'::jsonb, 'qa_data', NULL, 'always', 'Conditions b, c and d of WP24-01 over the lines of a closed period.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('northstar.settlement_line_ok_rate', 1, 'active', 'ratio', 'period', 'ratio', 'MetricReader:northstar.settlement_line_ok_rate', '{"tables":["app_tea.member_settlements"],"external":"D_ext, not available"}'::jsonb, 'po_ba', NULL, 'external_ledger', 'Always na until the external ledger count D_ext exists (WP24-02, WP24-03); never a rate of the system alone.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('ai.proposal_approval_rate', 1, 'active', 'ratio', 'rolling_28d', 'ratio', 'MetricReader:ai.proposal_approval_rate', '{"table":"platform.agent_proposals","columns":["status","decision_channel","decided_at","htx_code"],"filter":"decided by a person, not autopilot"}'::jsonb, 'ai_lead', NULL, 'agent_enabled', 'The A10 and HPDI readers keep their own formulas until the product owner approves the switch (WP16-02 decision 5).', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('payable.board_sum_legacy', 1, 'deprecated', 'VND', 'instant', 'sum', 'DirectorBoardUseCase.payable', '{"rule":"unpaid lines + open leaf - open advances, one sum over the cooperative"}'::jsonb, 'accountant', NULL, 'always', 'The director board formula, registered so old snapshots stay readable and the dual-run can compare.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('ai.proposal_reject_rate_legacy', 1, 'deprecated', 'ratio', 'rolling_28d', 'ratio', 'improvement-metrics.ts:reject_rate', '{"table":"platform.agent_proposals","rule":"A10 reject_rate: autopilot not excluded, created_at axis, 28 days"}'::jsonb, 'ai_lead', NULL, 'agent_enabled', 'The A10 formula, registered so existing baselines name the version they were measured with.', TIMESTAMPTZ '2026-12-04 00:00:00+00');

-- Row audit, as in 03-audit-triggers.sql (which also attaches it on every platform-up). Guarded: a database without the audit schema skips it.
DO $$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON core.metric_definitions
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $$;

COMMIT;

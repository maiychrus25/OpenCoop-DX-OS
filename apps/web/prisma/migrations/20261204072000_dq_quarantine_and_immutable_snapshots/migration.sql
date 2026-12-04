-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Data quality quarantine (WP17-01, Wave 5): the new table core.dq_quarantine_items, one row per open data problem of one cooperative.
-- Additive: no existing table is altered, and nothing in the app writes it yet (the writer and the queue come in later slices).
-- The table is not append-only but is guarded: an item is never deleted, its identity columns never change, its status only moves
-- forward (OPEN, ACKNOWLEDGED, RESOLVED or DISMISSED), and the acknowledgement and the resolution are written once. Every change is audited.
--
-- Immutable period snapshots (WP17-01 section 6) need no DDL here: core.metric_observations is already append-only
-- (migration 20261204062500_metric_registry_shadow: triggers metric_observations_append_only and metric_observations_no_truncate,
-- the unique key, and supersedes_id). A correction of a stored figure is a new row that names the old one; this table never edits one.
--
-- Rollback (the table is new and nothing else refers to it; its triggers go with it):
--   BEGIN;
--   DROP TABLE core.dq_quarantine_items;
--   DROP FUNCTION core.dq_quarantine_items_guard();
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204072000_dq_quarantine_and_immutable_snapshots';
--   COMMIT;
-- The audit events the table wrote stay in audit.events (that log is append-only). Nothing of core.metric_observations is touched.
BEGIN;

-- CreateTable
CREATE TABLE "core"."dq_quarantine_items" (
    "id" TEXT NOT NULL,
    "htx_profile_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "source_table" TEXT NOT NULL,
    "source_record_id" TEXT NOT NULL,
    "data_status" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "owner_role" TEXT NOT NULL,
    "exclude_from_kpi" BOOLEAN NOT NULL,
    "detail" JSONB,
    "detected_at" TIMESTAMPTZ(3) NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_id" TEXT,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" TEXT,
    "resolution_note" TEXT,
    "resolution_ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dq_quarantine_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dq_quarantine_items_htx_profile_id_status_detected_at_idx" ON "core"."dq_quarantine_items"("htx_profile_id", "status", "detected_at" DESC);

-- AddForeignKey
ALTER TABLE "core"."dq_quarantine_items" ADD CONSTRAINT "dq_quarantine_items_htx_profile_id_fkey" FOREIGN KEY ("htx_profile_id") REFERENCES "core"."htx_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The database refuses what the app would refuse.
ALTER TABLE "core"."dq_quarantine_items" ADD CONSTRAINT "dq_quarantine_items_check" CHECK (
  "rule_id" ~ '^DQ-(COMP|FRESH|VAL)-[0-9]{2}$'
  AND "severity" IN ('P0_BLOCKER', 'P1_WARN', 'P2_INFO')
  AND "status" IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED')
  -- The spec's data_steward is a manager (Tech Lead ruling Q4).
  AND "owner_role" IN ('manager', 'accountant', 'officer')
  AND "data_status" IN ('real', 'synthetic', 'insufficient_evidence')
  AND "source_table" <> '' AND "source_record_id" <> ''
  -- A P0 item that is still open keeps its figure out of every KPI; nothing else does.
  AND "exclude_from_kpi" = ("severity" = 'P0_BLOCKER' AND "status" IN ('OPEN', 'ACKNOWLEDGED'))
  -- A closed item says who closed it, when, and why (at least 10 characters once spaces, tabs and line breaks are trimmed); one that
  -- is not closed carries no part of a resolution, and an OPEN one no acknowledgement (so none can be pre-filled and survive).
  AND (("status" IN ('RESOLVED', 'DISMISSED'))
       = ("resolved_at" IS NOT NULL AND "resolved_by_id" IS NOT NULL AND length(btrim(coalesce("resolution_note", ''), E' \t\r\n')) >= 10))
  AND ("status" IN ('RESOLVED', 'DISMISSED')
       OR ("resolved_at" IS NULL AND "resolved_by_id" IS NULL AND "resolution_note" IS NULL AND "resolution_ref" IS NULL))
  AND ("status" <> 'OPEN' OR ("acknowledged_at" IS NULL AND "acknowledged_by_id" IS NULL))
  AND ("status" <> 'ACKNOWLEDGED' OR ("acknowledged_at" IS NOT NULL AND "acknowledged_by_id" IS NOT NULL)));

-- One open item per problem. Prisma cannot express a partial index, so this one lives only here (the drift test names it).
CREATE UNIQUE INDEX "dq_quarantine_items_open_key" ON "core"."dq_quarantine_items" ("htx_profile_id", "rule_id", "source_table", "source_record_id")
  WHERE "status" IN ('OPEN', 'ACKNOWLEDGED');

-- No delete, no truncate. An UPDATE may change only the status and the columns that go with it, only forward, and a column
-- once written is never rewritten. An UPDATE that changes nothing is allowed.
CREATE FUNCTION core.dq_quarantine_items_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'dq_quarantine_items is never deleted (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  IF to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'exclude_from_kpi' - 'acknowledged_at' - 'acknowledged_by_id' - 'resolved_at' - 'resolved_by_id' - 'resolution_note' - 'resolution_ref')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'exclude_from_kpi' - 'acknowledged_at' - 'acknowledged_by_id' - 'resolved_at' - 'resolved_by_id' - 'resolution_note' - 'resolution_ref') THEN
    RAISE EXCEPTION 'dq_quarantine_items: only the status and its resolution columns may change (item %)', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT (OLD.status = 'OPEN' AND NEW.status IN ('ACKNOWLEDGED', 'RESOLVED', 'DISMISSED')
          OR OLD.status = 'ACKNOWLEDGED' AND NEW.status IN ('RESOLVED', 'DISMISSED')) THEN
    RAISE EXCEPTION 'dq_quarantine_items: status cannot move from % to % (item %)', OLD.status, NEW.status, OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  -- Write-once: an acknowledgement stays as it was written (a move to ACKNOWLEDGED writes it, any other move keeps it).
  IF NEW.status <> 'ACKNOWLEDGED' AND (NEW.acknowledged_at, NEW.acknowledged_by_id) IS DISTINCT FROM (OLD.acknowledged_at, OLD.acknowledged_by_id) THEN
    RAISE EXCEPTION 'dq_quarantine_items: the acknowledgement is written once (item %)', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER dq_quarantine_items_guard BEFORE UPDATE OR DELETE ON "core"."dq_quarantine_items"
  FOR EACH ROW EXECUTE FUNCTION core.dq_quarantine_items_guard();
CREATE TRIGGER dq_quarantine_items_no_truncate BEFORE TRUNCATE ON "core"."dq_quarantine_items"
  FOR EACH STATEMENT EXECUTE FUNCTION core.dq_quarantine_items_guard();

-- Row audit, as in 03-audit-triggers.sql (which also attaches it on every platform-up). The resolving writer sets
-- set_config('dxos.actor', 'user:<id>', true) so the event names the person. Guarded: a database without the audit schema skips it.
DO $$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON core.dq_quarantine_items
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $$;

COMMIT;

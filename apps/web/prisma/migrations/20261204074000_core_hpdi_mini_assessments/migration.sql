-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- HPDI-Mini self-assessment (WP03-03, first half; Wave 5): core.assessments (one being collected, then published) and
-- core.assessment_snapshots (the immutable published result). Additive: no existing table is altered, and nothing in the app writes
-- these tables unless DXOS_HPDI_ASSESSMENT is on (off by default). The checks make a FULL-mode row, an official score, an axis
-- catalogue method or a DTI row impossible: FULL needs a new migration and a product owner decision.
--
-- Rollback (the tables are new, nothing else refers to them):
--   BEGIN;
--   DROP TABLE core.assessment_snapshots;
--   DROP TABLE core.assessments;
--   DROP FUNCTION core.assessment_snapshots_refuse_change();
--   DROP FUNCTION core.assessments_guard();
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204074000_core_hpdi_mini_assessments';
--   COMMIT;
BEGIN;

-- CreateTable
CREATE TABLE "core"."assessments" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "htx_profile_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "method_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "responses" JSONB NOT NULL DEFAULT '{}',
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."assessment_snapshots" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "htx_profile_id" TEXT NOT NULL,
    "assessment_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "mini_method_id" TEXT NOT NULL,
    "formula_method_id" TEXT NOT NULL,
    "axis_method_id" TEXT,
    "p_tenths" SMALLINT NOT NULL,
    "d_tenths" SMALLINT NOT NULL,
    "i_tenths" SMALLINT NOT NULL,
    "h_tenths" SMALLINT NOT NULL,
    "level" SMALLINT NOT NULL,
    "answers" JSONB NOT NULL,
    "responses" JSONB NOT NULL,
    "respondent_count" INTEGER NOT NULL,
    "input_hash" TEXT NOT NULL,
    "rounding_policy" TEXT NOT NULL DEFAULT 'half_up_1dp_h_residual',
    "data_status" TEXT NOT NULL,
    "is_official" BOOLEAN NOT NULL DEFAULT false,
    "assessed_at" TIMESTAMPTZ(3) NOT NULL,
    "published_by" TEXT NOT NULL,
    "supersedes_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assessments_id_htx_profile_id_key" ON "core"."assessments"("id", "htx_profile_id");
CREATE INDEX "assessments_htx_profile_id_created_at_idx" ON "core"."assessments"("htx_profile_id", "created_at" DESC);
-- One assessment being collected per cooperative; a second start fails with a unique violation.
CREATE UNIQUE INDEX "assessments_one_collecting_idx" ON "core"."assessments"("htx_profile_id") WHERE "status" = 'collecting';

CREATE UNIQUE INDEX "assessment_snapshots_assessment_id_key" ON "core"."assessment_snapshots"("assessment_id");
CREATE UNIQUE INDEX "assessment_snapshots_supersedes_id_key" ON "core"."assessment_snapshots"("supersedes_id");
CREATE UNIQUE INDEX "assessment_snapshots_id_htx_profile_id_key" ON "core"."assessment_snapshots"("id", "htx_profile_id");

-- AddForeignKey
ALTER TABLE "core"."assessments" ADD CONSTRAINT "assessments_htx_profile_id_fkey" FOREIGN KEY ("htx_profile_id") REFERENCES "core"."htx_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "core"."assessment_snapshots" ADD CONSTRAINT "assessment_snapshots_htx_profile_id_fkey" FOREIGN KEY ("htx_profile_id") REFERENCES "core"."htx_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Composite keys with the tenant column: an id from the client can never point into another cooperative.
ALTER TABLE "core"."assessment_snapshots" ADD CONSTRAINT "assessment_snapshots_assessment_fkey" FOREIGN KEY ("assessment_id", "htx_profile_id") REFERENCES "core"."assessments"("id", "htx_profile_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "core"."assessment_snapshots" ADD CONSTRAINT "assessment_snapshots_supersedes_fkey" FOREIGN KEY ("supersedes_id", "htx_profile_id") REFERENCES "core"."assessment_snapshots"("id", "htx_profile_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The database refuses what the app would refuse.
ALTER TABLE "core"."assessments" ADD CONSTRAINT "assessments_check" CHECK (
  "mode" = 'mini' AND "method_id" = 'hpdi-mini@1.0.0' AND "status" IN ('collecting', 'published')
  AND "row_version" >= 1 AND "created_by" <> ''
  AND (("status" = 'published') = ("published_at" IS NOT NULL)));
ALTER TABLE "core"."assessment_snapshots" ADD CONSTRAINT "assessment_snapshots_check" CHECK (
  "mode" = 'mini' AND "mini_method_id" = 'hpdi-mini@1.0.0' AND "formula_method_id" = 'hpdi-formula@1.0.0'
  -- No axis catalogue method and no official score exist yet (PO 2026-12-03, decision 3).
  AND "axis_method_id" IS NULL AND "is_official" = false
  AND "p_tenths" IN (0, 100, 200, 300) AND "d_tenths" IN (0, 100, 200, 300) AND "i_tenths" IN (0, 100, 200, 300)
  AND "h_tenths" = 1000 - "p_tenths" - "d_tenths" - "i_tenths" AND "h_tenths" >= 100
  AND "level" = (CASE WHEN "h_tenths" >= 800 THEN 1 WHEN "h_tenths" >= 600 THEN 2 WHEN "h_tenths" >= 400 THEN 3 WHEN "h_tenths" >= 200 THEN 4 ELSE 5 END)
  AND "respondent_count" >= 0 AND "input_hash" ~ '^[0-9a-f]{64}$' AND "published_by" <> ''
  -- A number that says it is real or synthetic; missing evidence never reaches a snapshot (principle 9).
  AND "data_status" IN ('real', 'synthetic')
  AND "supersedes_id" IS DISTINCT FROM "id");

-- A published assessment never changes, and the identity columns never change. No delete, no truncate.
CREATE FUNCTION core.assessments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'assessments is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'assessments: a published assessment never changes (%)', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.htx_profile_id IS DISTINCT FROM OLD.htx_profile_id OR NEW.mode IS DISTINCT FROM OLD.mode
     OR NEW.method_id IS DISTINCT FROM OLD.method_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'assessments: id, htx_profile_id, mode, method_id and created_by never change (%)', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER assessments_guard BEFORE UPDATE OR DELETE ON "core"."assessments"
  FOR EACH ROW EXECUTE FUNCTION core.assessments_guard();
CREATE TRIGGER assessments_no_truncate BEFORE TRUNCATE ON "core"."assessments"
  FOR EACH STATEMENT EXECUTE FUNCTION core.assessments_guard();

-- A snapshot never changes: a correction is a new snapshot that names the old one in supersedes_id.
CREATE FUNCTION core.assessment_snapshots_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'assessment_snapshots is append-only (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER assessment_snapshots_append_only BEFORE UPDATE OR DELETE ON "core"."assessment_snapshots"
  FOR EACH ROW EXECUTE FUNCTION core.assessment_snapshots_refuse_change();
CREATE TRIGGER assessment_snapshots_no_truncate BEFORE TRUNCATE ON "core"."assessment_snapshots"
  FOR EACH STATEMENT EXECUTE FUNCTION core.assessment_snapshots_refuse_change();

-- Row audit on assessments, as in 03-audit-triggers.sql (which also attaches it on every platform-up). Guarded: a database without
-- the audit schema skips it. Snapshots get none: they cannot change, and auditing them would copy every stored answer.
DO $$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON core.assessments
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $$;

COMMIT;

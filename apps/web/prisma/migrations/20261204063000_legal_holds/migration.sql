-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Legal Hold (WP22-03): core.legal_holds, the technical frame behind DXOS_DATA_LIFECYCLE (off). A hold is released by setting
-- released_by and released_at; rows are never deleted. The active-scope index is not UNIQUE on purpose: two legal matters can
-- hold the same scope at once, and each is released on its own.
--
-- Rollback (drops the table and its guard function; nothing else refers to them):
--   BEGIN;
--   DROP TABLE core.legal_holds;
--   DROP FUNCTION core.legal_holds_refuse_delete();
--   DROP FUNCTION core.legal_holds_release_only();
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204063000_legal_holds';
--   COMMIT;

BEGIN;

CREATE TABLE core.legal_holds (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  scope_type TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  placed_by TEXT NOT NULL,
  placed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_by TEXT NULL,
  released_at TIMESTAMP(3) NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT legal_holds_scope_type_check CHECK (scope_type IN ('htx', 'household', 'lot', 'settlement_period', 'document')),
  CONSTRAINT legal_holds_scope_id_check CHECK (char_length(scope_id) > 0),
  -- The whole-cooperative hold is exactly ('htx', '*').
  CONSTRAINT legal_holds_htx_scope_check CHECK (scope_type <> 'htx' OR scope_id = '*'),
  CONSTRAINT legal_holds_wildcard_scope_check CHECK (scope_id <> '*' OR scope_type = 'htx'),
  CONSTRAINT legal_holds_reason_check CHECK (char_length(btrim(reason)) > 0),
  CONSTRAINT legal_holds_release_pair_check CHECK ((released_by IS NULL) = (released_at IS NULL)),
  CONSTRAINT legal_holds_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles (id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX legal_holds_active_scope_idx ON core.legal_holds (htx_profile_id, scope_type, scope_id) WHERE released_at IS NULL;

-- The one UPDATE allowed is the release of an active hold; every other column stays as it was.
CREATE OR REPLACE FUNCTION core.legal_holds_release_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.released_at IS NULL AND NEW.released_at IS NOT NULL
     AND (NEW.id, NEW.htx_profile_id, NEW.scope_type, NEW.scope_id, NEW.reason, NEW.placed_by, NEW.placed_at, NEW.metadata)
         IS NOT DISTINCT FROM (OLD.id, OLD.htx_profile_id, OLD.scope_type, OLD.scope_id, OLD.reason, OLD.placed_by, OLD.placed_at, OLD.metadata) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'legal_holds allows only the release of an active hold (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER legal_holds_release_only BEFORE UPDATE ON core.legal_holds
  FOR EACH ROW EXECUTE FUNCTION core.legal_holds_release_only();

-- A hold is a legal record: it is released, never deleted.
CREATE OR REPLACE FUNCTION core.legal_holds_refuse_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'legal_holds rows are never deleted (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER legal_holds_no_delete BEFORE DELETE ON core.legal_holds
  FOR EACH ROW EXECUTE FUNCTION core.legal_holds_refuse_delete();
CREATE TRIGGER legal_holds_no_truncate BEFORE TRUNCATE ON core.legal_holds
  FOR EACH STATEMENT EXECUTE FUNCTION core.legal_holds_refuse_delete();

-- Row audit, as in 03-audit-triggers.sql. Guarded: a database without the audit schema skips it.
DO $$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON core.legal_holds
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $$;

COMMIT;

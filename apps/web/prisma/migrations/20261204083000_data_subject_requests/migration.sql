-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Data-subject request register (WP22-04): core.data_subject_requests, behind DXOS_DATA_LIFECYCLE (off). It records what a person asked
-- about their data, who checked their identity and what was decided; it deletes, exports and changes nothing by itself. The table holds
-- ids and codes only (no free text, no JSON, no number of days), because the audit log keeps a copy for ever.
-- A trigger allows seven status moves only: received->verified, received->refused, verified->fulfilled, verified->refused,
-- verified->on_hold, on_hold->fulfilled, on_hold->refused. Rows are never deleted. legal_hold_id is set exactly while the status is
-- on_hold and is cleared when the request leaves it (the audit log keeps the old value).
--
-- Rollback (drops the table and its guard functions; nothing else refers to them):
--   BEGIN;
--   DROP TABLE core.data_subject_requests;
--   DROP FUNCTION core.data_subject_requests_moves_only();
--   DROP FUNCTION core.data_subject_requests_refuse_delete();
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204083000_data_subject_requests';
--   COMMIT;

BEGIN;

CREATE TABLE core.data_subject_requests (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  received_via TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  identity_check TEXT NULL,
  refusal_reason TEXT NULL,
  legal_hold_id TEXT NULL,
  requested_by TEXT NOT NULL,
  verified_by TEXT NULL,
  decided_by TEXT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP(3) NULL,
  decided_at TIMESTAMP(3) NULL,
  CONSTRAINT dsr_kind_check CHECK (kind IN ('access', 'export', 'rectify', 'delete')),
  CONSTRAINT dsr_subject_type_check CHECK (subject_type IN ('household', 'member_user', 'chat_customer')),
  CONSTRAINT dsr_subject_id_check CHECK (char_length(subject_id) > 0),
  CONSTRAINT dsr_received_via_check CHECK (received_via IN ('in_person', 'phone', 'written', 'online')),
  CONSTRAINT dsr_status_check CHECK (status IN ('received', 'verified', 'on_hold', 'fulfilled', 'refused')),
  CONSTRAINT dsr_identity_check_check CHECK (identity_check IS NULL OR identity_check IN ('id_document_seen', 'known_in_person', 'account_login')),
  CONSTRAINT dsr_refusal_reason_check CHECK (refusal_reason IS NULL OR refusal_reason IN
    ('identity_not_verified', 'not_the_data_subject', 'legal_obligation_to_keep', 'duplicate_request', 'handled_outside_system')),
  -- The nullable columns follow the status.
  CONSTRAINT dsr_verification_trio_check CHECK ((identity_check IS NULL) = (verified_by IS NULL) AND (identity_check IS NULL) = (verified_at IS NULL)),
  CONSTRAINT dsr_received_unverified_check CHECK (status <> 'received' OR identity_check IS NULL),
  CONSTRAINT dsr_verified_needs_identity_check CHECK (status NOT IN ('verified', 'on_hold', 'fulfilled') OR identity_check IS NOT NULL),
  CONSTRAINT dsr_decision_pair_check CHECK ((decided_by IS NULL) = (decided_at IS NULL) AND ((decided_by IS NOT NULL) = (status IN ('fulfilled', 'refused')))),
  CONSTRAINT dsr_refusal_reason_status_check CHECK ((refusal_reason IS NOT NULL) = (status = 'refused')),
  CONSTRAINT dsr_legal_hold_status_check CHECK ((legal_hold_id IS NOT NULL) = (status = 'on_hold')),
  CONSTRAINT data_subject_requests_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT data_subject_requests_legal_hold_id_fkey FOREIGN KEY (legal_hold_id) REFERENCES core.legal_holds (id) ON DELETE RESTRICT ON UPDATE CASCADE
);

-- One open request of a kind per subject: two managers recording at once cannot both win.
CREATE UNIQUE INDEX dsr_one_open_per_subject_idx ON core.data_subject_requests (htx_profile_id, kind, subject_type, subject_id)
  WHERE status IN ('received', 'verified', 'on_hold');
CREATE INDEX dsr_list_idx ON core.data_subject_requests (htx_profile_id, created_at DESC, id DESC);

-- Only the seven moves; the columns of the identity of the request, and the verification once made, never change.
CREATE OR REPLACE FUNCTION core.data_subject_requests_moves_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.status || '>' || NEW.status) = ANY (ARRAY[
       'received>verified', 'received>refused', 'verified>fulfilled', 'verified>refused', 'verified>on_hold', 'on_hold>fulfilled', 'on_hold>refused'])
     AND (NEW.id, NEW.htx_profile_id, NEW.kind, NEW.subject_type, NEW.subject_id, NEW.received_via, NEW.requested_by, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.htx_profile_id, OLD.kind, OLD.subject_type, OLD.subject_id, OLD.received_via, OLD.requested_by, OLD.created_at)
     AND (OLD.status = 'received' AND NEW.status = 'verified'
          OR (NEW.identity_check, NEW.verified_by, NEW.verified_at) IS NOT DISTINCT FROM (OLD.identity_check, OLD.verified_by, OLD.verified_at)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'data_subject_requests allows only the listed status moves (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER data_subject_requests_moves_only BEFORE UPDATE ON core.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION core.data_subject_requests_moves_only();

-- A request is a record of a decision: it is moved on, never deleted.
CREATE OR REPLACE FUNCTION core.data_subject_requests_refuse_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'data_subject_requests rows are never deleted (% refused)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER data_subject_requests_no_delete BEFORE DELETE ON core.data_subject_requests
  FOR EACH ROW EXECUTE FUNCTION core.data_subject_requests_refuse_delete();
CREATE TRIGGER data_subject_requests_no_truncate BEFORE TRUNCATE ON core.data_subject_requests
  FOR EACH STATEMENT EXECUTE FUNCTION core.data_subject_requests_refuse_delete();

-- Row audit, as in 03-audit-triggers.sql. Guarded: a database without the audit schema skips it. No masking is needed: there is no text.
DO $$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON core.data_subject_requests
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $$;

COMMIT;

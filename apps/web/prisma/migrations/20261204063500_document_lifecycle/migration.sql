-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers

-- WP07-02 document lifecycle, additive only: new types, tables and trigger functions in schema core; no existing table is altered
-- and nothing is backfilled (adopting an old file is a request of its own).
-- Rollback (it destroys the rows of the six tables, so first: pg_dump -t 'core.document_spaces' -t 'core.documents'
-- -t 'core.document_versions' -t 'core.document_publications' -t 'core.document_rag_phase_requests' -t 'core.document_rag_phase_changes').
-- After switching DXOS_DOC_LIFECYCLE off, in ONE transaction, in this order (dropping a table drops its triggers):
--   ALTER TABLE core.documents DROP CONSTRAINT documents_current_version_id_id_fkey, DROP CONSTRAINT documents_derived_from_version_id_htx_profile_id_fkey;
--   DROP TABLE core.document_rag_phase_changes; DROP TABLE core.document_rag_phase_requests; DROP TABLE core.document_publications;
--   DROP TABLE core.document_versions; DROP TABLE core.documents; DROP TABLE core.document_spaces;
--   DROP FUNCTION core.document_versions_guard(); DROP FUNCTION core.document_append_only_guard(); DROP FUNCTION core.document_publication_actor_guard();
--   DROP TYPE core.document_zone, core.document_kind, core.document_state, core.document_space_status, core.document_review_state,
--     core.document_publication_action, core.document_rag_phase, core.document_rag_request_status;
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204063500_document_lifecycle';
-- Objects under para/<htx>/_store/ stay where they are.
-- Order with the earlier label migration 20261203160000_document_labels: core.documents.classification uses its type, so that migration
-- cannot be rolled back (DROP TYPE core.document_classification fails) before this one has been.

BEGIN;

CREATE TYPE core.document_zone AS ENUM ('PROJECTS', 'AREAS', 'RESOURCES', 'ARCHIVES');
CREATE TYPE core.document_kind AS ENUM ('GENERAL', 'SOP', 'FORM', 'RECORD');
CREATE TYPE core.document_state AS ENUM ('ACTIVE', 'ARCHIVED', 'WITHDRAWN');
CREATE TYPE core.document_space_status AS ENUM ('ACTIVE', 'CLOSED');
CREATE TYPE core.document_review_state AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');
CREATE TYPE core.document_publication_action AS ENUM ('PUBLISH', 'WITHDRAW');
CREATE TYPE core.document_rag_phase AS ENUM ('A', 'B', 'C');
CREATE TYPE core.document_rag_request_status AS ENUM ('PENDING', 'APPROVED', 'SUPERSEDED');

CREATE TABLE core.document_spaces (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  zone core.document_zone NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  due_on DATE,
  status core.document_space_status NOT NULL DEFAULT 'ACTIVE',
  closed_at TIMESTAMP(3),
  closed_by_id TEXT,
  close_note TEXT,
  created_by_id TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT document_spaces_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_spaces_zone_check CHECK (zone IN ('PROJECTS', 'AREAS')),
  CONSTRAINT document_spaces_owner_check CHECK (owner_user_id <> ''),
  CONSTRAINT document_spaces_due_check CHECK (zone <> 'PROJECTS' OR due_on IS NOT NULL)
);
CREATE UNIQUE INDEX document_spaces_htx_profile_id_zone_slug_key ON core.document_spaces (htx_profile_id, zone, slug);
CREATE UNIQUE INDEX document_spaces_id_htx_profile_id_key ON core.document_spaces (id, htx_profile_id);

CREATE TABLE core.documents (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  space_id TEXT,
  zone core.document_zone NOT NULL,
  title TEXT NOT NULL,
  doc_kind core.document_kind NOT NULL DEFAULT 'GENERAL',
  classification core.document_classification NOT NULL DEFAULT 'CONFIDENTIAL',
  ai_allowed BOOLEAN NOT NULL DEFAULT true,
  owner_user_id TEXT,
  curator_id TEXT,
  current_version_id TEXT,
  state core.document_state NOT NULL DEFAULT 'ACTIVE',
  archived_at TIMESTAMP(3),
  derived_from_version_id TEXT,
  created_by_id TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT documents_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT documents_space_id_htx_profile_id_fkey FOREIGN KEY (space_id, htx_profile_id)
    REFERENCES core.document_spaces(id, htx_profile_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX documents_id_htx_profile_id_key ON core.documents (id, htx_profile_id);
CREATE INDEX documents_htx_profile_id_zone_state_idx ON core.documents (htx_profile_id, zone, state);

CREATE TABLE core.document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  htx_profile_id TEXT NOT NULL,
  version_no INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  adopted_from_key TEXT,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes BIGINT,
  sha256 CHAR(64),
  etag TEXT,
  review_state core.document_review_state NOT NULL DEFAULT 'DRAFT',
  change_note TEXT,
  created_by_id TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP(3),
  submitted_at TIMESTAMP(3),
  reviewed_by_id TEXT,
  reviewed_at TIMESTAMP(3),
  review_note TEXT,
  CONSTRAINT document_versions_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_versions_document_id_htx_profile_id_fkey FOREIGN KEY (document_id, htx_profile_id)
    REFERENCES core.documents(id, htx_profile_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_versions_version_no_check CHECK (version_no > 0),
  CONSTRAINT document_versions_sha256_check CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  -- A version that went to review or was approved has bytes that were hashed on the server.
  CONSTRAINT document_versions_hashed_check CHECK (review_state IN ('DRAFT', 'REJECTED') OR (sha256 IS NOT NULL AND size_bytes IS NOT NULL AND etag IS NOT NULL)),
  -- No self-approval: whoever created a version never reviews it, also when there is only one manager.
  CONSTRAINT document_versions_no_self_review_check CHECK (reviewed_by_id IS NULL OR reviewed_by_id <> created_by_id),
  -- A decision always names the reviewer, so the check above cannot be passed with a NULL.
  CONSTRAINT document_versions_reviewer_check CHECK (review_state NOT IN ('APPROVED', 'REJECTED') OR reviewed_by_id IS NOT NULL)
);
CREATE UNIQUE INDEX document_versions_storage_key_key ON core.document_versions (storage_key);
CREATE UNIQUE INDEX document_versions_document_id_version_no_key ON core.document_versions (document_id, version_no);
CREATE UNIQUE INDEX document_versions_id_document_id_key ON core.document_versions (id, document_id);
CREATE UNIQUE INDEX document_versions_id_htx_profile_id_key ON core.document_versions (id, htx_profile_id);
CREATE UNIQUE INDEX document_versions_htx_profile_id_adopted_from_key_key ON core.document_versions (htx_profile_id, adopted_from_key);

-- The pointers back to versions are added now that the table exists: the effective version and the source of a promotion can
-- name only a version of the same document, or of the same cooperative.
ALTER TABLE core.documents
  ADD CONSTRAINT documents_current_version_id_id_fkey FOREIGN KEY (current_version_id, id)
    REFERENCES core.document_versions(id, document_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT documents_derived_from_version_id_htx_profile_id_fkey FOREIGN KEY (derived_from_version_id, htx_profile_id)
    REFERENCES core.document_versions(id, htx_profile_id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE core.document_publications (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  htx_profile_id TEXT NOT NULL,
  version_id TEXT,
  previous_version_id TEXT,
  action core.document_publication_action NOT NULL,
  actor_id TEXT NOT NULL,
  at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  request_hash CHAR(64) NOT NULL,
  CONSTRAINT document_publications_document_id_htx_profile_id_fkey FOREIGN KEY (document_id, htx_profile_id)
    REFERENCES core.documents(id, htx_profile_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_publications_version_id_document_id_fkey FOREIGN KEY (version_id, document_id)
    REFERENCES core.document_versions(id, document_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_publications_previous_version_id_document_id_fkey FOREIGN KEY (previous_version_id, document_id)
    REFERENCES core.document_versions(id, document_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_publications_action_check CHECK ((action = 'PUBLISH') = (version_id IS NOT NULL))
);
CREATE UNIQUE INDEX document_publications_document_id_idempotency_key_key ON core.document_publications (document_id, idempotency_key);

-- One request at a time per cooperative (PENDING); a newer request supersedes the old one.
CREATE TABLE core.document_rag_phase_requests (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  to_phase core.document_rag_phase NOT NULL,
  status core.document_rag_request_status NOT NULL DEFAULT 'PENDING',
  requested_by_id TEXT NOT NULL,
  requested_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  difference JSONB NOT NULL,
  CONSTRAINT document_rag_phase_requests_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles(id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX document_rag_phase_requests_one_pending_key ON core.document_rag_phase_requests (htx_profile_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX document_rag_phase_requests_id_htx_profile_id_key ON core.document_rag_phase_requests (id, htx_profile_id);

-- Append-only: the phase of a cooperative is the to_phase of its newest row (A when it has none). Each row names who asked, who
-- approved (never the same person) and the difference: the documents that enter or leave the reading scope of the model.
CREATE TABLE core.document_rag_phase_changes (
  id TEXT PRIMARY KEY,
  htx_profile_id TEXT NOT NULL,
  seq SERIAL NOT NULL,
  request_id TEXT NOT NULL,
  from_phase core.document_rag_phase NOT NULL,
  to_phase core.document_rag_phase NOT NULL,
  requested_by_id TEXT NOT NULL,
  requested_at TIMESTAMP(3) NOT NULL,
  approved_by_id TEXT NOT NULL,
  approved_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  difference JSONB NOT NULL,
  CONSTRAINT document_rag_phase_changes_htx_profile_id_fkey FOREIGN KEY (htx_profile_id) REFERENCES core.htx_profiles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_rag_phase_changes_request_id_htx_profile_id_fkey FOREIGN KEY (request_id, htx_profile_id)
    REFERENCES core.document_rag_phase_requests(id, htx_profile_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT document_rag_phase_changes_one_step_check CHECK (
    (from_phase = 'A' AND to_phase = 'B') OR (from_phase = 'B' AND to_phase IN ('A', 'C')) OR (from_phase = 'C' AND to_phase = 'B')),
  CONSTRAINT document_rag_phase_changes_two_people_check CHECK (approved_by_id <> requested_by_id)
);
CREATE UNIQUE INDEX document_rag_phase_changes_request_id_key ON core.document_rag_phase_changes (request_id);
CREATE INDEX document_rag_phase_changes_htx_profile_id_seq_idx ON core.document_rag_phase_changes (htx_profile_id, seq);

CREATE FUNCTION core.document_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document_versions is append-only: a version is never deleted';
  END IF;
  IF NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.htx_profile_id IS DISTINCT FROM OLD.htx_profile_id OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id THEN
    RAISE EXCEPTION 'document_versions: storage_key, document, cooperative, number and author are immutable';
  END IF;
  -- The hash and the size are written once, when the server has read the uploaded object, and never change after that.
  IF (OLD.sha256 IS NOT NULL AND NEW.sha256 IS DISTINCT FROM OLD.sha256)
     OR (OLD.size_bytes IS NOT NULL AND NEW.size_bytes IS DISTINCT FROM OLD.size_bytes) THEN
    RAISE EXCEPTION 'document_versions: sha256 and size_bytes are immutable once set';
  END IF;
  -- Written once: the reviewer, the flat file a version was adopted from and the etag of the hashed object.
  IF (OLD.reviewed_by_id IS NOT NULL AND NEW.reviewed_by_id IS DISTINCT FROM OLD.reviewed_by_id)
     OR (OLD.adopted_from_key IS NOT NULL AND NEW.adopted_from_key IS DISTINCT FROM OLD.adopted_from_key)
     OR (OLD.etag IS NOT NULL AND NEW.etag IS DISTINCT FROM OLD.etag) THEN
    RAISE EXCEPTION 'document_versions: reviewed_by_id, adopted_from_key and etag are immutable once set';
  END IF;
  -- The review moves one way only: DRAFT, SUBMITTED, then APPROVED or REJECTED.
  IF NEW.review_state IS DISTINCT FROM OLD.review_state AND NOT
     ((OLD.review_state = 'DRAFT' AND NEW.review_state = 'SUBMITTED') OR (OLD.review_state = 'SUBMITTED' AND NEW.review_state IN ('APPROVED', 'REJECTED'))) THEN
    RAISE EXCEPTION 'document_versions: review_state cannot move from % to %', OLD.review_state, NEW.review_state;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER document_versions_guard BEFORE UPDATE OR DELETE ON core.document_versions
  FOR EACH ROW EXECUTE FUNCTION core.document_versions_guard();

CREATE FUNCTION core.document_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
-- Whoever created a version never publishes it, even when no one else reviewed it differently.
CREATE FUNCTION core.document_publication_actor_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'PUBLISH' AND EXISTS (SELECT 1 FROM core.document_versions v WHERE v.id = NEW.version_id AND v.created_by_id = NEW.actor_id) THEN
    RAISE EXCEPTION 'document_publications: the author of a version cannot publish it';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER document_publications_actor_guard BEFORE INSERT ON core.document_publications
  FOR EACH ROW EXECUTE FUNCTION core.document_publication_actor_guard();

CREATE TRIGGER document_publications_append_only BEFORE UPDATE OR DELETE ON core.document_publications
  FOR EACH ROW EXECUTE FUNCTION core.document_append_only_guard();
CREATE TRIGGER document_rag_phase_changes_append_only BEFORE UPDATE OR DELETE ON core.document_rag_phase_changes
  FOR EACH ROW EXECUTE FUNCTION core.document_append_only_guard();

-- TRUNCATE skips row triggers, so each table has a statement trigger too (as member_ledger_entries has).
CREATE TRIGGER document_versions_no_truncate BEFORE TRUNCATE ON core.document_versions
  FOR EACH STATEMENT EXECUTE FUNCTION core.document_append_only_guard();
CREATE TRIGGER document_publications_no_truncate BEFORE TRUNCATE ON core.document_publications
  FOR EACH STATEMENT EXECUTE FUNCTION core.document_append_only_guard();
CREATE TRIGGER document_rag_phase_changes_no_truncate BEFORE TRUNCATE ON core.document_rag_phase_changes
  FOR EACH STATEMENT EXECUTE FUNCTION core.document_append_only_guard();

COMMIT;

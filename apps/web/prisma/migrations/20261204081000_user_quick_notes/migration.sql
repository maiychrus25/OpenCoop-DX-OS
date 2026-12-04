-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP06-02: platform.user_quick_notes, personal quick notes kept per (cooperative, user, role in use), and the audit masking of their free text
-- (content and tags never enter the append-only audit log). Nothing writes a note unless DXOS_QUICK_NOTES is on (off by default). Additive and
-- re-runnable. The table lives outside Prisma's models (platform/postgres/init/08-agent.sql holds the same statements for new databases; the
-- audit bodies are also in platform/postgres/init/03-audit-triggers.sql). linked_task_id has no foreign key and nothing sets it yet.
--
-- Rollback (a build without this migration never reads the table):
--   1. Turn DXOS_QUICK_NOTES off.
--   2. DROP TABLE IF EXISTS platform.user_quick_notes;   (its trigger, index and CHECKs go with it)
--   3. DROP FUNCTION IF EXISTS platform.quick_note_tags_valid(text[]);
--   4. Put the previous audit bodies back: run the two CREATE OR REPLACE statements (audit.redact_row, audit.capture_row) of
--      20261204070500_audit_redact_staff_text/migration.sql, then revert platform/postgres/init/03-audit-triggers.sql the same way.
--      (Events already written stay, as the log is append-only.)
--   5. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204081000_user_quick_notes'; without that row removed, a later
--      `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts create the table again. Notes are personal text: take a copy first if they matter.

DO $mig$
BEGIN
  IF to_regnamespace('platform') IS NOT NULL AND to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION platform.quick_note_tags_valid(tags text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE AS $fn$
      SELECT cardinality(tags) <= 5 AND coalesce((SELECT bool_and(t IS NOT NULL AND char_length(btrim(t)) BETWEEN 1 AND 32) FROM unnest(tags) AS t), true)
    $fn$;
    CREATE TABLE IF NOT EXISTS platform.user_quick_notes (
      id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      htx_code       text        NOT NULL,
      owner_user_id  text        NOT NULL,
      owner_role     text        NOT NULL CHECK (owner_role IN ('manager', 'officer', 'accountant')),
      content        text        NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 1000),
      tags           text[]      NOT NULL DEFAULT '{}' CHECK (platform.quick_note_tags_valid(tags)),
      triage_state   text        NOT NULL DEFAULT 'inbox' CHECK (triage_state IN ('inbox', 'triaged', 'waiting', 'converted', 'archived')),
      linked_task_id uuid        NULL,
      data_status    text        NOT NULL CHECK (data_status IN ('real', 'synthetic', 'insufficient_evidence')),
      created_at     timestamptz NOT NULL DEFAULT now(),
      updated_at     timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS user_quick_notes_owner ON platform.user_quick_notes (htx_code, owner_user_id, owner_role, updated_at DESC);
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.user_quick_notes
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $mig$;

-- Audit masking: the same bodies as 20261204070500_audit_redact_staff_text with user_quick_notes added (content, tags). Guarded: a database
-- without the audit schema skips it.
BEGIN;

DO $mig$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    DECLARE k text;
    BEGIN
      IF row_data IS NULL OR tbl IS NULL OR tbl NOT IN ('households','dq_quarantine_items','care_tickets','user_quick_notes') THEN RETURN row_data; END IF;
      FOREACH k IN ARRAY CASE tbl WHEN 'households' THEN ARRAY['phone','address','bank_bin','bank_account','bank_account_name']
                                  WHEN 'dq_quarantine_items' THEN ARRAY['resolution_note']
                                  WHEN 'user_quick_notes' THEN ARRAY['content','tags'] ELSE ARRAY['resolution_proof_vi'] END LOOP
        IF row_data ->> k IS NOT NULL THEN row_data := jsonb_set(row_data, ARRAY[k], '"<redacted>"'::jsonb); END IF;
      END LOOP;
      RETURN row_data;
    END $fn$;

    CREATE OR REPLACE FUNCTION audit.capture_row() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    DECLARE
      v_old jsonb := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
      v_new jsonb := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END;
      v_changed jsonb;
      v_last4 jsonb;
      v_row_id text;
    BEGIN
      IF TG_TABLE_NAME = 'households' THEN
        -- Which personal fields changed, by name only (computed from the raw values before they are redacted).
        IF TG_OP = 'UPDATE' THEN
          SELECT coalesce(jsonb_agg(k ORDER BY ord), '[]'::jsonb) INTO v_changed
            FROM unnest(ARRAY['phone','address','bank_bin','bank_account','bank_account_name']) WITH ORDINALITY AS f(k, ord)
           WHERE v_old -> k IS DISTINCT FROM v_new -> k;
          IF (v_old ->> 'bank_account') IS DISTINCT FROM (v_new ->> 'bank_account') THEN
            v_last4 := jsonb_build_object('bank_account', jsonb_build_object(
              'old', right(nullif(v_old ->> 'bank_account', ''), 4),
              'new', right(nullif(v_new ->> 'bank_account', ''), 4)
            ));
          END IF;
        END IF;
        v_old := audit.redact_row(TG_TABLE_NAME, v_old);
        v_new := audit.redact_row(TG_TABLE_NAME, v_new);
        IF TG_OP = 'UPDATE' THEN
          v_new := v_new || jsonb_build_object('_redacted_changed', v_changed);
          IF v_last4 IS NOT NULL THEN v_new := v_new || jsonb_build_object('_redacted_last4', v_last4); END IF;
        ELSIF TG_OP = 'DELETE' THEN v_old := v_old || jsonb_build_object('_redacted_changed', '[]'::jsonb);
        END IF;
      ELSIF TG_TABLE_NAME IN ('dq_quarantine_items','care_tickets','user_quick_notes') THEN
        v_old := audit.redact_row(TG_TABLE_NAME, v_old);
        v_new := audit.redact_row(TG_TABLE_NAME, v_new);
      END IF;
      -- The row id is the `id` column; only core.metric_definitions (key metric_id + version) reads `metric_id@version`. Any other table without an id is refused, never logged with an empty id.
      v_row_id := coalesce(v_new ->> 'id', v_old ->> 'id',
        CASE WHEN TG_TABLE_NAME = 'metric_definitions' THEN concat_ws('@', coalesce(v_new, v_old) ->> 'metric_id', coalesce(v_new, v_old) ->> 'version') END);
      IF v_row_id IS NULL THEN RAISE EXCEPTION 'audit.capture_row: % has no id', TG_TABLE_NAME; END IF;
      PERFORM audit.append_event('db', TG_TABLE_NAME, TG_OP, v_row_id,
        audit.current_actor(), v_old, v_new);
      RETURN NULL;
    END $fn$;
  END IF;
END $mig$;

COMMIT;

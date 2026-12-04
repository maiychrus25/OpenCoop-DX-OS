-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Row audit redacts text typed by staff (Wave 5): audit.redact_row masks core.dq_quarantine_items.resolution_note and
-- care_tickets.resolution_proof_vi like the household personal fields, and audit.capture_row calls it for those two tables before the
-- event is hashed. The audit log is append-only and hash-chained, so text that can name a customer must never enter it. The rows
-- themselves keep the text. The functions match by table name only; this migration creates no table. Both are CREATE OR REPLACE, so it
-- can run again. Guarded: a database without the audit schema skips it. The same text is in platform/postgres/init/03-audit-triggers.sql.
--
-- Rollback (restores the previous bodies; events already written stay, as the log is append-only):
--   BEGIN;
--   CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
--   LANGUAGE plpgsql IMMUTABLE AS $$
--   DECLARE k text;
--   BEGIN
--     IF row_data IS NULL OR tbl IS DISTINCT FROM 'households' THEN RETURN row_data; END IF;
--     FOREACH k IN ARRAY ARRAY['phone','address','bank_bin','bank_account','bank_account_name'] LOOP
--       IF row_data ->> k IS NOT NULL THEN row_data := jsonb_set(row_data, ARRAY[k], '"<redacted>"'::jsonb); END IF;
--     END LOOP;
--     RETURN row_data;
--   END $$;
--
--   CREATE OR REPLACE FUNCTION audit.capture_row() RETURNS trigger
--   LANGUAGE plpgsql AS $$
--   DECLARE
--     v_old jsonb := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
--     v_new jsonb := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END;
--     v_changed jsonb;
--     v_last4 jsonb;
--     v_row_id text;
--   BEGIN
--     IF TG_TABLE_NAME = 'households' THEN
--       -- Which personal fields changed, by name only (computed from the raw values before they are redacted).
--       IF TG_OP = 'UPDATE' THEN
--         SELECT coalesce(jsonb_agg(k ORDER BY ord), '[]'::jsonb) INTO v_changed
--           FROM unnest(ARRAY['phone','address','bank_bin','bank_account','bank_account_name']) WITH ORDINALITY AS f(k, ord)
--          WHERE v_old -> k IS DISTINCT FROM v_new -> k;
--         IF (v_old ->> 'bank_account') IS DISTINCT FROM (v_new ->> 'bank_account') THEN
--           v_last4 := jsonb_build_object('bank_account', jsonb_build_object(
--             'old', right(nullif(v_old ->> 'bank_account', ''), 4),
--             'new', right(nullif(v_new ->> 'bank_account', ''), 4)
--           ));
--         END IF;
--       END IF;
--       v_old := audit.redact_row(TG_TABLE_NAME, v_old);
--       v_new := audit.redact_row(TG_TABLE_NAME, v_new);
--       IF TG_OP = 'UPDATE' THEN
--         v_new := v_new || jsonb_build_object('_redacted_changed', v_changed);
--         IF v_last4 IS NOT NULL THEN v_new := v_new || jsonb_build_object('_redacted_last4', v_last4); END IF;
--       ELSIF TG_OP = 'DELETE' THEN v_old := v_old || jsonb_build_object('_redacted_changed', '[]'::jsonb);
--       END IF;
--     END IF;
--     -- The row id is the `id` column; only core.metric_definitions (key metric_id + version) reads `metric_id@version`. Any other table without an id is refused, never logged with an empty id.
--     v_row_id := coalesce(v_new ->> 'id', v_old ->> 'id',
--       CASE WHEN TG_TABLE_NAME = 'metric_definitions' THEN concat_ws('@', coalesce(v_new, v_old) ->> 'metric_id', coalesce(v_new, v_old) ->> 'version') END);
--     IF v_row_id IS NULL THEN RAISE EXCEPTION 'audit.capture_row: % has no id', TG_TABLE_NAME; END IF;
--     PERFORM audit.append_event('db', TG_TABLE_NAME, TG_OP, v_row_id,
--       audit.current_actor(), v_old, v_new);
--     RETURN NULL;
--   END $$;
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204070500_audit_redact_staff_text';
--   COMMIT;
-- Also revert platform/postgres/init/03-audit-triggers.sql to the previous bodies: platform-init runs on every start and would install the
-- new bodies again.
BEGIN;

DO $mig$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    DECLARE k text;
    BEGIN
      IF row_data IS NULL OR tbl IS NULL OR tbl NOT IN ('households','dq_quarantine_items','care_tickets') THEN RETURN row_data; END IF;
      FOREACH k IN ARRAY CASE tbl WHEN 'households' THEN ARRAY['phone','address','bank_bin','bank_account','bank_account_name']
                                  WHEN 'dq_quarantine_items' THEN ARRAY['resolution_note'] ELSE ARRAY['resolution_proof_vi'] END LOOP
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
      ELSIF TG_TABLE_NAME IN ('dq_quarantine_items','care_tickets') THEN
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

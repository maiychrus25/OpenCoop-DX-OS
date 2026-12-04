-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP10-02: platform.dx_journey_records, the append-only history of a cooperative's DX Journey (Assessment -> Pain -> Quick Win -> Review), cycle
-- after cycle, and the audit masking of its five _vi texts (pain_vi, metric_name_vi, metric_source_vi, stop_criteria_vi, decision_note_vi), so
-- the append-only audit log never holds them. Nothing writes a row unless DXOS_DX_JOURNEY is on (off by default). Additive and re-runnable.
-- The table lives outside Prisma's models (platform/postgres/init/08-agent.sql holds the same statements for new databases; the audit bodies are
-- also in platform/postgres/init/03-audit-triggers.sql). The audit bodies are those of 20261204081100_audit_redact_staff_task_outcome with
-- dx_journey_records added; every other branch is unchanged. Guarded: a database without the platform or audit schema skips it.
--
-- Rollback (a build without this migration never reads the table):
--   1. Turn DXOS_DX_JOURNEY off.
--   2. DROP TABLE IF EXISTS platform.dx_journey_records;   (its triggers and CHECKs go with it; take a copy first if the history matters)
--   3. DROP FUNCTION IF EXISTS platform.dx_journey_records_append_only();
--   4. Put the bodies of 20261204081100_audit_redact_staff_task_outcome back (events already written stay, as the log is append-only):
--   BEGIN;
--   CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
--   LANGUAGE plpgsql IMMUTABLE AS $$
--   DECLARE k text;
--   BEGIN
--     IF row_data IS NULL OR tbl IS NULL OR tbl NOT IN ('households','dq_quarantine_items','care_tickets','user_quick_notes','staff_tasks') THEN RETURN row_data; END IF;
--     FOREACH k IN ARRAY CASE tbl WHEN 'households' THEN ARRAY['phone','address','bank_bin','bank_account','bank_account_name']
--                                 WHEN 'dq_quarantine_items' THEN ARRAY['resolution_note']
--                                 WHEN 'user_quick_notes' THEN ARRAY['content','tags']
--                                 WHEN 'staff_tasks' THEN ARRAY['outcome_vi'] ELSE ARRAY['resolution_proof_vi'] END LOOP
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
--     ELSIF TG_TABLE_NAME IN ('dq_quarantine_items','care_tickets','user_quick_notes','staff_tasks') THEN
--       v_old := audit.redact_row(TG_TABLE_NAME, v_old);
--       v_new := audit.redact_row(TG_TABLE_NAME, v_new);
--     END IF;
--     -- The row id is the `id` column; only core.metric_definitions (key metric_id + version) reads `metric_id@version`. Any other table without an id is refused, never logged with an empty id.
--     v_row_id := coalesce(v_new ->> 'id', v_old ->> 'id',
--       CASE WHEN TG_TABLE_NAME = 'metric_definitions' THEN concat_ws('@', coalesce(v_new, v_old) ->> 'metric_id', coalesce(v_new, v_old) ->> 'version') END);
--     IF v_row_id IS NULL THEN RAISE EXCEPTION 'audit.capture_row: % has no id', TG_TABLE_NAME; END IF;
--     PERFORM audit.append_event('db', TG_TABLE_NAME, TG_OP, v_row_id,
--       audit.current_actor(), v_old, v_new);
--     RETURN NULL;
--   END $$;
--   COMMIT;
--   5. Revert platform/postgres/init/03-audit-triggers.sql and 08-agent.sql the same way, and
--      DELETE FROM public._prisma_migrations WHERE migration_name = '20261204084000_dx_journey_records'; without that row removed, a later
--      `prisma migrate deploy` believes the migration already ran and will not apply it again.

DO $mig$
BEGIN
  IF to_regnamespace('platform') IS NOT NULL AND to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION platform.dx_journey_records_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      RAISE EXCEPTION 'dx_journey_records is append-only';
    END $fn$;
    CREATE TABLE IF NOT EXISTS platform.dx_journey_records (
      id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      htx_code               text        NOT NULL,
      cycle_no               int         NOT NULL CHECK (cycle_no >= 1),
      seq                    int         NOT NULL CHECK (seq >= 1),
      stage                  text        NOT NULL CHECK (stage IN ('assessment', 'pain', 'quick_win', 'review')),
      recorded_at            timestamptz NOT NULL DEFAULT now(),
      recorded_by            text        NOT NULL,
      data_status            text        NOT NULL CHECK (data_status IN ('real', 'synthetic', 'insufficient_evidence')),
      assessment_snapshot_id text        NULL,
      formula_version        text        NULL,
      mini_version           text        NULL,
      pain_vi                text        NULL,
      metric_name_vi         text        NULL,
      metric_unit            text        NULL,
      metric_window_days     int         NULL,
      metric_source_vi       text        NULL,
      baseline_value         numeric     NULL,
      stop_criteria_vi       text        NULL,
      sponsor_user_id        text        NULL,
      owner_user_id          text        NULL,
      backup_user_id         text        NULL,
      goal_key               text        NULL,
      next_action_task_id    uuid        NULL,
      after_value            numeric     NULL,
      decision               text        NULL CHECK (decision IN ('hold', 'integrate', 'stop')),
      decision_note_vi       text        NULL,
      decided_by             text        NULL,
      CONSTRAINT dx_journey_records_position UNIQUE (htx_code, cycle_no, seq),
      CONSTRAINT dx_journey_records_assessment_cols CHECK (CASE WHEN stage = 'assessment'
        THEN assessment_snapshot_id IS NOT NULL AND formula_version IS NOT NULL AND mini_version IS NOT NULL
        ELSE assessment_snapshot_id IS NULL AND formula_version IS NULL AND mini_version IS NULL END),
      CONSTRAINT dx_journey_records_pain_cols CHECK (COALESCE(CASE WHEN stage = 'pain'
        THEN char_length(btrim(pain_vi)) BETWEEN 1 AND 300 AND char_length(btrim(metric_name_vi)) BETWEEN 1 AND 120
          AND char_length(btrim(metric_unit)) BETWEEN 1 AND 20 AND metric_window_days BETWEEN 1 AND 366
          AND char_length(btrim(metric_source_vi)) BETWEEN 1 AND 120 AND char_length(btrim(stop_criteria_vi)) BETWEEN 1 AND 300
          AND sponsor_user_id IS NOT NULL
        ELSE pain_vi IS NULL AND metric_name_vi IS NULL AND metric_unit IS NULL AND metric_window_days IS NULL AND metric_source_vi IS NULL
          AND baseline_value IS NULL AND stop_criteria_vi IS NULL AND sponsor_user_id IS NULL END, false)),
      CONSTRAINT dx_journey_records_baseline CHECK (stage <> 'pain' OR ((baseline_value IS NULL) = (data_status = 'insufficient_evidence'))),
      CONSTRAINT dx_journey_records_quick_win_cols CHECK (CASE WHEN stage = 'quick_win'
        THEN owner_user_id IS NOT NULL AND goal_key IS NOT NULL AND next_action_task_id IS NOT NULL AND backup_user_id IS DISTINCT FROM owner_user_id
        ELSE owner_user_id IS NULL AND backup_user_id IS NULL AND goal_key IS NULL AND next_action_task_id IS NULL END),
      CONSTRAINT dx_journey_records_review_cols CHECK (COALESCE(CASE WHEN stage = 'review'
        THEN decision IS NOT NULL AND char_length(btrim(decision_note_vi)) BETWEEN 1 AND 300 AND decided_by IS NOT NULL
          AND ((after_value IS NULL) = (data_status = 'insufficient_evidence'))
        ELSE after_value IS NULL AND decision IS NULL AND decision_note_vi IS NULL AND decided_by IS NULL END, false))
    );
    CREATE OR REPLACE TRIGGER dx_journey_records_append_only BEFORE UPDATE OR DELETE ON platform.dx_journey_records
      FOR EACH ROW EXECUTE FUNCTION platform.dx_journey_records_append_only();
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.dx_journey_records
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
  END IF;
END $mig$;

BEGIN;

DO $mig$
BEGIN
  IF to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE AS $fn$
    DECLARE k text;
    BEGIN
      IF row_data IS NULL OR tbl IS NULL OR tbl NOT IN ('households','dq_quarantine_items','care_tickets','user_quick_notes','staff_tasks','dx_journey_records') THEN RETURN row_data; END IF;
      FOREACH k IN ARRAY CASE tbl WHEN 'households' THEN ARRAY['phone','address','bank_bin','bank_account','bank_account_name']
                                  WHEN 'dq_quarantine_items' THEN ARRAY['resolution_note']
                                  WHEN 'user_quick_notes' THEN ARRAY['content','tags']
                                  WHEN 'staff_tasks' THEN ARRAY['outcome_vi']
                                  WHEN 'dx_journey_records' THEN ARRAY['pain_vi','metric_name_vi','metric_source_vi','stop_criteria_vi','decision_note_vi'] ELSE ARRAY['resolution_proof_vi'] END LOOP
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
      ELSIF TG_TABLE_NAME IN ('dq_quarantine_items','care_tickets','user_quick_notes','staff_tasks','dx_journey_records') THEN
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

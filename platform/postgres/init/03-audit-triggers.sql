-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Row-level audit capture on business tables (idempotent; tables are attached only once they exist).
-- Household personal fields are masked before hashing the stored payload. Bank account changes retain only their suffixes.
-- Text typed by staff that can name a customer (dq_quarantine_items.resolution_note, care_tickets.resolution_proof_vi, user_quick_notes.content and tags, staff_tasks.outcome_vi, and the five _vi texts of dx_journey_records) is masked the same way: the audit log is append-only, so it never holds that text.
-- Idempotent: an already redacted value is replaced by the same marker.
CREATE OR REPLACE FUNCTION audit.redact_row(tbl text, row_data jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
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
END $$;

CREATE OR REPLACE FUNCTION audit.capture_row() RETURNS trigger
LANGUAGE plpgsql AS $$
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
END $$;

DO $$
DECLARE t text; s text;
BEGIN
  FOREACH t IN ARRAY ARRAY['htx_profiles','households','parcels','parcel_crop_cycles','journal_entries',
                           'journal_activities','lots','lot_parcels','disease_reports','htx_memberships',
                           'pesticide_products','htx_pesticide_labels',
                           'leaf_grades','daily_leaf_prices','fresh_leaf_tickets',
                           'input_items','input_advances','settlement_periods','member_settlements','member_ledger_entries',
                           'processing_batches','processing_batch_outputs','lot_batch_sources',
                           'sales_orders','sales_order_lines','sales_payments',
                           'htx_certificates','lot_certificates','disease_labels','legal_holds','data_subject_requests','step_owners','assessments',
                           'metric_definitions','dq_quarantine_items',
                           'document_spaces','documents','document_versions','document_publications',
                           'document_rag_phase_requests','document_rag_phase_changes'] LOOP
    -- The table is found in the first schema that has it (core, app_tea, public), so this file is right before the
    -- migrations, after each wave that moves tables, and on every later platform-up.
    FOREACH s IN ARRAY ARRAY['core','app_tea','public'] LOOP
      IF to_regclass(format('%I.%I', s, t)) IS NOT NULL THEN
        EXECUTE format('CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON %I.%I '
                       'FOR EACH ROW EXECUTE FUNCTION audit.capture_row()', s, t);
        EXIT;
      END IF;
    END LOOP;
  END LOOP;
END $$;

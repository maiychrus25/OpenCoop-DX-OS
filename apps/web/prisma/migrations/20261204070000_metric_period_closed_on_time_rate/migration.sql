-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Metric registry, shadow (WP16-03, second part; Wave 4): one new definition, period_closed_on_time_rate version 1 (Product Owner
-- decision 2026-12-04, item 8, K = 3 days). Definitions never change, so this is an INSERT, not an UPDATE of an existing row. Data only:
-- no table, trigger or column changes. It is not a goal of any agent: the Product Owner wants a baseline first.
--
-- ON CONFLICT DO NOTHING: running it again (or on a database that already holds the definition) is a no-op, never an error.
--
-- Rollback (nothing refers to the row until the observation writer stores a figure for it; once it has, the foreign key keeps the
-- definition and the rollback stops here, because the append-only trigger of core.metric_observations refuses the DELETE of those
-- figures unless the table owner lifts it). Note that the INSERT below fires the audit trigger `dxos_audit_row` (audit.capture_row)
-- when the audit schema exists, and so does the DELETE of the rollback: the audit events of both stay, because the audit log is
-- append-only. DISABLE TRIGGER needs the owner of core.metric_definitions; run the rollback as that role.
--   BEGIN;
--   ALTER TABLE core.metric_definitions DISABLE TRIGGER metric_definitions_guard;
--   DELETE FROM core.metric_definitions WHERE metric_id = 'period_closed_on_time_rate' AND version = 1;
--   ALTER TABLE core.metric_definitions ENABLE TRIGGER metric_definitions_guard;
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204070000_metric_period_closed_on_time_rate';
--   COMMIT;
BEGIN;

INSERT INTO "core"."metric_definitions"
  ("metric_id", "version", "status", "unit", "window_kind", "aggregation", "formula_ref", "source", "owner_role", "min_coverage", "applicability", "change_note", "valid_from")
VALUES
  ('period_closed_on_time_rate', 1, 'active', 'ratio', 'window', 'ratio', 'MetricReader:period_closed_on_time_rate', '{"table":"app_tea.settlement_periods","columns":["date_to","status","closed_at"],"numerator":"periods closed within 3 days after their last day","denominator":"periods whose last day is in the window, closed, or still open past that deadline","days":3}'::jsonb, 'ba', NULL, 'always', 'K = 3 days (PO decision 2026-12-04, item 8). A baseline first: not a goal of any agent. Deadline = end of the last day plus 3 whole days; an open period counts as late only once the deadline has passed.', TIMESTAMPTZ '2026-12-04 00:00:00+00')
ON CONFLICT DO NOTHING;

COMMIT;

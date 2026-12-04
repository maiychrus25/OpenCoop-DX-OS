-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Agent outcome metrics (WP21-02, last part; Wave 5 lane 3, S7): three definitions in core.metric_definitions, read in shadow only
-- (DXOS_METRIC_SHADOW): ai.proposal_approval_rate version 2 (agent-origin proposals, autopilot and human-request kinds out),
-- ai.execution_success_rate version 1 and ai.cost_per_outcome version 1 (unit USD). Data only: no table, column, constraint or trigger changes.
-- Definitions never change, so these are INSERTs; version 1 of the approval rate is untouched and every reader that names it still reads it.
-- min_coverage stays NULL: it is a ratio of 0 to 1, and the 10-decision floor of approval v2 is a provisional constant in the code
-- (MIN_AGENT_DECISIONS, a question for the Product Owner).
--
-- ON CONFLICT DO NOTHING: running it again (or on a database that already holds the rows) is a no-op, never an error.
--
-- Rollback (possible only while no observation points at the rows: once the shadow writer has stored a figure for one, the foreign key
-- keeps its definition, and the append-only trigger of core.metric_observations refuses the DELETE of those figures unless the table owner
-- lifts it). The INSERT below and the DELETE of the rollback fire the audit trigger `dxos_audit_row` when the audit schema exists: those audit
-- events stay, because the audit log is append-only. DISABLE TRIGGER needs the owner of core.metric_definitions; run the rollback as that role.
--   BEGIN;
--   ALTER TABLE core.metric_definitions DISABLE TRIGGER metric_definitions_guard;
--   DELETE FROM core.metric_definitions WHERE (metric_id, version) IN (('ai.proposal_approval_rate', 2), ('ai.execution_success_rate', 1), ('ai.cost_per_outcome', 1));
--   ALTER TABLE core.metric_definitions ENABLE TRIGGER metric_definitions_guard;
--   DELETE FROM public._prisma_migrations WHERE migration_name = '20261204073200_agent_outcome_metrics';
--   COMMIT;
BEGIN;

INSERT INTO "core"."metric_definitions"
  ("metric_id", "version", "status", "unit", "window_kind", "aggregation", "formula_ref", "source", "owner_role", "min_coverage", "applicability", "change_note", "valid_from")
VALUES
  ('ai.proposal_approval_rate', 2, 'active', 'ratio', 'rolling_28d', 'ratio', 'MetricReader:ai.proposal_approval_rate@2',
   '{"table":"platform.agent_proposals","columns":["status","origin","decision_channel","decided_at","kind","htx_code"],"filter":"origin = agent, decided by a person (not autopilot), human-request kinds out","minimum":"missing below 10 decisions in the window (provisional, in code)"}'::jsonb,
   'ai_lead', NULL, 'agent_enabled', 'Version 1 counts a person''s drafts (origin user) too; version 2 counts proposals the agent made. Shadow only: no screen, A10 or HPDI reads it.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('ai.execution_success_rate', 1, 'active', 'ratio', 'rolling_28d', 'ratio', 'MetricReader:ai.execution_success_rate',
   '{"table":"platform.agent_proposals","columns":["execution_status","origin","decided_at","expires_at","kind","htx_code"],"numerator":"execution_status = executed_ok","denominator":"executed_ok, exec_failed, stale, expired, bookkeeping_pending","filter":"origin = agent, human-request kinds out"}'::jsonb,
   'ai_lead', NULL, 'agent_enabled', 'A failed, stale or expired proposal is in the denominator and never in the numerator; a proposal that never ran is in neither. Autopilot runs count: they ran.', TIMESTAMPTZ '2026-12-04 00:00:00+00'),
  ('ai.cost_per_outcome', 1, 'active', 'USD', 'rolling_28d', 'ratio', 'MetricReader:ai.cost_per_outcome',
   '{"tables":["platform.agent_runs","platform.agent_proposals"],"columns":["cost_estimate","cost_status","outcome_status","execution_status"],"numerator":"sum of cost_estimate of runs finished in the window","denominator":"agent proposals executed_ok and verified_achieved whose linked improvement of the same cooperative has its latest verdict (after_4w, else after_2w) in the window","scope":"htx or agent:<name>","infra_cost":"not included"}'::jsonb,
   'ai_lead', NULL, 'agent_enabled', 'Four decimals of USD. Not applicable (na) with no agent enabled. Missing (never 0) while any run in the window has an unknown cost; null with the spend as wasted when nothing was achieved. Infrastructure cost is not included.', TIMESTAMPTZ '2026-12-04 00:00:00+00')
ON CONFLICT DO NOTHING;

COMMIT;

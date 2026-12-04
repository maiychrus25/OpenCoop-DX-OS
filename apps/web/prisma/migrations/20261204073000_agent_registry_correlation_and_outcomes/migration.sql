-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP19-02 (Wave 5, Lane 3, S2). One additive, re-runnable part: the trace columns of the agent tables, which live outside Prisma's
-- models (platform/postgres/init/08-agent.sql holds the same statements for new databases).
--   platform.agent_runs:      correlation_id (born at run start), profile_version (set by the web from the registry, never by the agent),
--                             source_event_id (the outbox event that started the run).
--   platform.agent_proposals: correlation_id (copied from the run, else its own), profile_version, and three status columns
--                             (execution_status, outcome_status, error_category) that later slices write; nothing writes them here.
-- Old rows keep NULL. Guarded like 20261204061000_step_owners_and_task_acceptance.
--
-- Rollback (nothing carries a new status value, so it is real):
--   1. DROP INDEX IF EXISTS platform.agent_runs_correlation; DROP INDEX IF EXISTS platform.agent_proposals_correlation;
--   2. ALTER TABLE platform.agent_proposals DROP COLUMN IF EXISTS correlation_id, DROP COLUMN IF EXISTS profile_version,
--      DROP COLUMN IF EXISTS execution_status, DROP COLUMN IF EXISTS outcome_status, DROP COLUMN IF EXISTS error_category;
--   3. ALTER TABLE platform.agent_runs DROP COLUMN IF EXISTS correlation_id, DROP COLUMN IF EXISTS profile_version, DROP COLUMN IF EXISTS source_event_id;
--   4. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204073000_agent_registry_correlation_and_outcomes'; without that row
--      removed, a later `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts add the columns back. The code that writes them must be rolled back first.

DO $$
BEGIN
  IF to_regclass('platform.agent_runs') IS NOT NULL AND to_regclass('platform.agent_proposals') IS NOT NULL THEN
    -- The id is added without a default (no table rewrite) and the default is set after: old rows stay NULL, new rows get an id.
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS correlation_id uuid NULL;
    ALTER TABLE platform.agent_runs ALTER COLUMN correlation_id SET DEFAULT gen_random_uuid();
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS profile_version text NULL CHECK (char_length(profile_version) <= 80);
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS source_event_id text NULL CHECK (char_length(source_event_id) <= 64);
    CREATE INDEX IF NOT EXISTS agent_runs_correlation ON platform.agent_runs (correlation_id);

    ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS correlation_id uuid NULL;
    ALTER TABLE platform.agent_proposals ALTER COLUMN correlation_id SET DEFAULT gen_random_uuid();
    ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS profile_version text NULL CHECK (char_length(profile_version) <= 80);
    -- The three status columns below are written by later slices (execution, outcome, error); nothing writes them yet.
    ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS execution_status text NULL
      CHECK (execution_status IN ('running', 'executed_ok', 'exec_failed', 'rejected_by_human', 'policy_blocked', 'stale', 'expired', 'skipped_budget', 'skipped_no_data', 'handoff_to_human', 'bookkeeping_pending'));
    ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS outcome_status text NULL
      CHECK (outcome_status IN ('pending_observation', 'verified_achieved', 'verified_partial', 'verified_no_effect', 'rework_required', 'adverse_event', 'unmeasured'));
    ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS error_category text NULL
      CHECK (error_category IN ('budget_exhausted_or_unpriced', 'external_llm_disabled', 'provider_unavailable_or_timeout', 'policy_or_rbac_blocked', 'evidence_stale_or_invalid', 'execution_domain_error', 'bookkeeping_or_infra_error'));
    CREATE INDEX IF NOT EXISTS agent_proposals_correlation ON platform.agent_proposals (correlation_id);
  END IF;
END $$;

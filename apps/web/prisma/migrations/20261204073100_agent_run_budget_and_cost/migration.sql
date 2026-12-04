-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP21-02 (Wave 5, Lane 3, S5). One additive, re-runnable part on platform.agent_runs, which lives outside Prisma's models
-- (platform/postgres/init/08-agent.sql holds the same statements for new databases):
--   reserved_usd   what a run still going holds against the month (only an external-provider run reserves);
--   cost_status    'measured' | 'internal' | 'unknown' (a paid call whose model has no price is 'unknown', never 0);
--   error_category the same seven codes as agent_proposals.error_category.
-- Rows written before this migration keep NULL in all three: no backfill.
--
-- Rollback (nothing carries a new status value, so it is real; the code that writes the columns must be rolled back first):
--   1. DROP INDEX IF EXISTS platform.agent_runs_running;
--   2. ALTER TABLE platform.agent_runs DROP COLUMN IF EXISTS reserved_usd, DROP COLUMN IF EXISTS cost_status, DROP COLUMN IF EXISTS error_category;
--   3. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204073100_agent_run_budget_and_cost'; without that row
--      removed, a later `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts add the columns back.

DO $$
BEGIN
  IF to_regclass('platform.agent_runs') IS NOT NULL THEN
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS reserved_usd numeric(12,4) NULL CHECK (reserved_usd >= 0);
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS cost_status text NULL CHECK (cost_status IN ('measured', 'internal', 'unknown'));
    ALTER TABLE platform.agent_runs ADD COLUMN IF NOT EXISTS error_category text NULL
      CHECK (error_category IN ('budget_exhausted_or_unpriced', 'external_llm_disabled', 'provider_unavailable_or_timeout', 'policy_or_rbac_blocked', 'evidence_stale_or_invalid', 'execution_domain_error', 'bookkeeping_or_infra_error'));
    CREATE INDEX IF NOT EXISTS agent_runs_running ON platform.agent_runs (htx_code, started_at) WHERE status = 'running';
  END IF;
END $$;

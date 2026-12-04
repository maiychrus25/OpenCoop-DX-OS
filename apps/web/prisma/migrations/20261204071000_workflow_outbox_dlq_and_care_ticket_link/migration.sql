-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP12-02 (first half): platform.workflow_core_runs becomes a run ledger. It was a bare key row (a claim was an INSERT, a release a DELETE), so a
-- crash after the claim lost the event and a retry after a partial send repeated the notifications already sent. The row now carries a status,
-- the attempt count (claims, also the fencing token), the failure count (the only count that dead-letters a run), a lease, how many notification steps are done, and a dead letter. Additive and re-runnable; old rows and the
-- `care.feedback_asked` markers get the defaults (status 'done', attempts 1) and are never claimed again, as before. `id` is added NULL and the
-- default is set in a second statement, so the table is not rewritten; old rows keep a NULL id. The table lives outside Prisma's models
-- (platform/postgres/init/08-agent.sql holds the same statements for new databases). Guarded like 20261202150000_staff_tasks.
--
-- Rollback (an older build knows only "a row exists = already done", so it reads rows in status running, failed, skipped or limited as done):
--   1. DELETE FROM platform.workflow_core_runs WHERE status IN ('running', 'failed', 'skipped', 'limited');
--      (the old build had no such rows: a skip, a limit or an error deleted the row, so absent is what it expects. Rows in dead_letter or
--      dismissed stay: the old build reads them as done, which is what an ended run means.)
--   2. DROP INDEX IF EXISTS platform.workflow_core_runs_id, platform.workflow_core_runs_due, platform.workflow_core_runs_stale,
--      platform.workflow_core_runs_list, platform.workflow_core_runs_event;
--   3. ALTER TABLE platform.workflow_core_runs DROP COLUMN IF EXISTS id, DROP COLUMN IF EXISTS status, DROP COLUMN IF EXISTS attempts, DROP COLUMN IF EXISTS failures,
--      DROP COLUMN IF EXISTS lease_until, DROP COLUMN IF EXISTS next_attempt_at, DROP COLUMN IF EXISTS effects_done, DROP COLUMN IF EXISTS event_id,
--      DROP COLUMN IF EXISTS app_id, DROP COLUMN IF EXISTS app_version, DROP COLUMN IF EXISTS outcome_reason, DROP COLUMN IF EXISTS error_code,
--      DROP COLUMN IF EXISTS finished_at, DROP COLUMN IF EXISTS updated_at;   (the CHECKs go with their columns)
--   4. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204071000_workflow_outbox_dlq_and_care_ticket_link'; without that row
--      removed, a later `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts add the columns back. Roll back the application first (the new build needs the columns).

DO $$
BEGIN
  IF to_regclass('platform.workflow_core_runs') IS NOT NULL THEN
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS id uuid NULL;
    ALTER TABLE platform.workflow_core_runs ALTER COLUMN id SET DEFAULT gen_random_uuid();
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'done'
      CHECK (status IN ('running', 'done', 'skipped', 'limited', 'failed', 'dead_letter', 'dismissed'));
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 1 CHECK (attempts >= 1);
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS failures int NOT NULL DEFAULT 0 CHECK (failures >= 0);
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS lease_until timestamptz NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS effects_done smallint NOT NULL DEFAULT 0 CHECK (effects_done >= 0);
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS event_id bigint NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS app_id text NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS app_version text NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS outcome_reason text NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS error_code text NULL CHECK (char_length(error_code) <= 120);
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS finished_at timestamptz NULL;
    ALTER TABLE platform.workflow_core_runs ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
    CREATE UNIQUE INDEX IF NOT EXISTS workflow_core_runs_id ON platform.workflow_core_runs (id) WHERE id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS workflow_core_runs_due ON platform.workflow_core_runs (htx_code, next_attempt_at) WHERE status IN ('failed', 'limited');
    CREATE INDEX IF NOT EXISTS workflow_core_runs_stale ON platform.workflow_core_runs (htx_code, lease_until) WHERE status = 'running';
    CREATE INDEX IF NOT EXISTS workflow_core_runs_list ON platform.workflow_core_runs (htx_code, created_at DESC);
    CREATE INDEX IF NOT EXISTS workflow_core_runs_event ON platform.workflow_core_runs (event_id) WHERE event_id IS NOT NULL;
  END IF;
END $$;

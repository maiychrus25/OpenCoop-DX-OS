-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Staff tasks, WP05-02: the "5 RÕ" fields of a pilot step task (step_code, subject, outcome, goal), one open task per subject, and the
-- wait for acceptance (needs_acceptance + submitted_at) with its guard branch. platform.staff_tasks lives outside Prisma's models
-- (platform/postgres/init/08-agent.sql holds the same statements for new databases). Additive: existing rows keep NULLs and
-- needs_acceptance = false. Guarded like 20261202150000_staff_tasks, which this migration follows.
--
-- Rollback (nothing carries a new status value, so it is real):
--   1. UPDATE platform.staff_tasks SET submitted_at = NULL WHERE submitted_at IS NOT NULL AND status <> 'done';
--   2. restore the body of platform.staff_tasks_guard() to the one in 20261202150000_staff_tasks (two IF branches, no needs_acceptance);
--   3. DROP INDEX IF EXISTS platform.staff_tasks_one_open_per_subject;
--   4. ALTER TABLE platform.staff_tasks DROP CONSTRAINT IF EXISTS staff_tasks_subject_check, then DROP COLUMN IF EXISTS
--      step_code, subject_kind, subject_id, needs_acceptance, submitted_at, outcome_vi, goal_key, goal_plan_id.
--   Do the same in 08-agent.sql, or the init scripts add them back.
DO $$
BEGIN
  IF to_regclass('platform.staff_tasks') IS NOT NULL AND to_regclass('platform.strategy_plans') IS NOT NULL THEN
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS step_code text NULL CHECK (step_code IN ('S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'));
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS subject_kind text NULL CHECK (subject_kind IN ('settlement_period', 'member_settlement', 'fresh_leaf_ticket'));
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS subject_id text NULL;
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS needs_acceptance boolean NOT NULL DEFAULT false;
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS submitted_at timestamptz NULL;
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS outcome_vi text NULL CHECK (outcome_vi IS NULL OR char_length(outcome_vi) <= 300);
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS goal_key text NULL;
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS goal_plan_id uuid NULL REFERENCES platform.strategy_plans(id);
    ALTER TABLE platform.staff_tasks DROP CONSTRAINT IF EXISTS staff_tasks_subject_check;
    ALTER TABLE platform.staff_tasks ADD CONSTRAINT staff_tasks_subject_check
      CHECK ((subject_kind IS NULL) = (subject_id IS NULL) AND (subject_id IS NULL OR step_code IS NOT NULL));
    CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_one_open_per_subject ON platform.staff_tasks (htx_code, step_code, subject_kind, subject_id)
      WHERE status <> 'done' AND subject_id IS NOT NULL;

    -- Replaces the guard of 20261202150000_staff_tasks (which runs first on a new database): the same two branches, plus one.
    CREATE OR REPLACE FUNCTION platform.staff_tasks_guard() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF OLD.status = 'done' AND (NEW.status <> 'done' OR NEW.assignee_ref <> OLD.assignee_ref OR NEW.assignee_kind <> OLD.assignee_kind) THEN
        RAISE EXCEPTION 'staff task % is done', OLD.id USING ERRCODE = 'DX409';
      END IF;
      IF OLD.status = 'in_progress' AND NEW.status = 'open' THEN
        RAISE EXCEPTION 'staff task % cannot go back to open', OLD.id USING ERRCODE = 'DX409';
      END IF;
      IF NEW.status = 'done' AND OLD.status <> 'done' AND NEW.needs_acceptance AND NEW.submitted_at IS NULL
         AND NEW.closed_reason IS DISTINCT FROM 'source_closed' THEN
        RAISE EXCEPTION 'staff task % needs acceptance before it is done', OLD.id USING ERRCODE = 'DX409';
      END IF;
      RETURN NEW;
    END $fn$;
  END IF;
END $$;

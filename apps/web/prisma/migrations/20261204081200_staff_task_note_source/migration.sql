-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP06-02 (note to task): two nullable columns on platform.staff_tasks, priority (must/should/could/wont) and source_id (what the task came
-- from, `note:<noteId>` for a task made from a quick note), and one task per (cooperative, source_kind, source_id). Additive and re-runnable;
-- existing rows keep NULLs, so every other flow behaves as before. staff_tasks_guard() is not touched: it reads no new column. The table
-- lives outside Prisma's models (platform/postgres/init/08-agent.sql holds the same statements for new databases). Guarded like
-- 20261202150000_staff_tasks: a database without the table skips it.
--
-- Rollback (nothing else reads the columns once the code is rolled back and DXOS_QUICK_NOTES is off):
--   1. DROP INDEX IF EXISTS platform.staff_tasks_one_per_source;
--   2. ALTER TABLE platform.staff_tasks DROP COLUMN IF EXISTS source_id, DROP COLUMN IF EXISTS priority;
--      (a task made from a note keeps its row; the note keeps linked_task_id)
--   3. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204081200_staff_task_note_source'; without that row removed,
--      a later `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts add the columns back.

DO $mig$
BEGIN
  IF to_regclass('platform.staff_tasks') IS NOT NULL THEN
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS priority text NULL CHECK (priority IN ('must', 'should', 'could', 'wont'));
    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS source_id text NULL CHECK (source_id IS NULL OR char_length(source_id) BETWEEN 1 AND 80);
    CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_one_per_source ON platform.staff_tasks (htx_code, source_kind, source_id) WHERE source_id IS NOT NULL;
  END IF;
END $mig$;

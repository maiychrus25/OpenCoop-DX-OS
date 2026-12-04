-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- WP09-02 (first half): platform.care_tickets, one row per hand-off episode of a care conversation (who owns it, when the first staff answer
-- came, what proves it was resolved), and platform.staff_tasks.care_ticket_id, which links a staff task to its ticket so that two approved
-- proposals for one ticket give one open task. The columns for pause, reopen and the customer score are created now; no code path sets
-- them yet (the SLA calendar, pause, reopen and CSAT come next). Nothing writes a ticket unless DXOS_CARE_TICKETS is on (off by default).
-- Additive and re-runnable. The tables live outside Prisma's models (platform/postgres/init/08-agent.sql holds the same statements for
-- new databases). Guarded like 20261202150000_staff_tasks. The guard trigger raises DX409; the audit trigger records every transition.
--
-- Rollback (a build without this migration never reads the table or the column):
--   1. DROP INDEX IF EXISTS platform.staff_tasks_one_open_per_care_ticket;
--   2. ALTER TABLE platform.staff_tasks DROP COLUMN IF EXISTS care_ticket_id;
--   3. DROP TABLE IF EXISTS platform.care_tickets;   (its triggers, indexes and CHECKs go with it)
--   4. DROP FUNCTION IF EXISTS platform.care_tickets_guard();
--   5. DELETE FROM public._prisma_migrations WHERE migration_name = '20261204071500_care_ticket_lifecycle'; without that row removed,
--      a later `prisma migrate deploy` believes the migration already ran and will not apply it again.
--   Do the same in 08-agent.sql, or the init scripts create the table again. With DXOS_CARE_TICKETS off the application names neither the
--   table nor the column in any statement (the task insert is byte-identical to the one before this migration), so turn it off first, then drop.
--   Live tickets stay as they are while it is off, and turning it on again reuses such a ticket for the session's next hand-off.

DO $$
BEGIN
  IF to_regclass('platform.chat_sessions') IS NOT NULL AND to_regclass('platform.staff_tasks') IS NOT NULL
     AND to_regprocedure('audit.capture_row()') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS platform.care_tickets (
      id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      htx_code                text        NOT NULL,
      session_id              uuid        NOT NULL REFERENCES platform.chat_sessions(id) ON DELETE RESTRICT,
      source_channel          text        NOT NULL CHECK (source_channel IN ('telegram', 'zalo', 'web')),
      source_id               text        NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 200),
      status                  text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      owner_user_id           text        NULL,
      opened_at               timestamptz NOT NULL DEFAULT now(),
      first_response_at       timestamptz NULL,
      paused_at               timestamptz NULL,
      paused_business_minutes int         NOT NULL DEFAULT 0 CHECK (paused_business_minutes >= 0),
      closed_at               timestamptz NULL,
      closed_by               text        NULL,
      close_kind              text        NULL CHECK (close_kind IN ('resolved', 'released', 'source_closed')),
      resolution_proof_vi     text        NULL CHECK (resolution_proof_vi IS NULL OR char_length(resolution_proof_vi) BETWEEN 10 AND 500),
      previous_ticket_id      uuid        NULL REFERENCES platform.care_tickets(id),
      reopen_count            int         NOT NULL DEFAULT 0,
      reopen_reason_vi        text        NULL CHECK (reopen_reason_vi IS NULL OR char_length(reopen_reason_vi) BETWEEN 5 AND 300),
      feedback_asked_at       timestamptz NULL,
      csat_score              smallint    NULL CHECK (csat_score BETWEEN 1 AND 5),
      csat_recorded_at        timestamptz NULL,
      data_status             text        NULL CHECK (data_status IN ('real', 'synthetic', 'insufficient_evidence')),
      created_at              timestamptz NOT NULL DEFAULT now(),
      updated_at              timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT care_tickets_closed_check CHECK ((status = 'closed') = (closed_at IS NOT NULL AND close_kind IS NOT NULL)),
      CONSTRAINT care_tickets_proof_check CHECK (close_kind IS DISTINCT FROM 'resolved' OR (resolution_proof_vi IS NOT NULL AND closed_by IS NOT NULL)),
      CONSTRAINT care_tickets_csat_check CHECK ((csat_score IS NULL) = (csat_recorded_at IS NULL)),
      CONSTRAINT care_tickets_source_key UNIQUE (htx_code, source_channel, source_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS care_tickets_one_live_per_session ON platform.care_tickets (session_id) WHERE status = 'open';
    CREATE INDEX IF NOT EXISTS care_tickets_htx_status ON platform.care_tickets (htx_code, status, opened_at DESC);
    CREATE INDEX IF NOT EXISTS care_tickets_csat_pending ON platform.care_tickets (htx_code, feedback_asked_at)
      WHERE feedback_asked_at IS NOT NULL AND csat_score IS NULL;

    -- A set score never changes. A closed ticket keeps its close (its proof changes only to the erasure placeholder, when the customer is erased); it goes back to open only from `resolved`, counted once, with a reason.
    -- The cooperative and the session of a ticket never change.
    CREATE OR REPLACE FUNCTION platform.care_tickets_guard() RETURNS trigger
    LANGUAGE plpgsql AS $fn$
    BEGIN
      IF NEW.htx_code <> OLD.htx_code OR NEW.session_id <> OLD.session_id THEN
        RAISE EXCEPTION 'care ticket % cannot change cooperative or session', OLD.id USING ERRCODE = 'DX409';
      END IF;
      IF OLD.csat_score IS NOT NULL AND NEW.csat_score IS DISTINCT FROM OLD.csat_score THEN
        RAISE EXCEPTION 'care ticket % already has a score', OLD.id USING ERRCODE = 'DX409';
      END IF;
      IF OLD.status = 'closed' THEN
        IF NEW.status = 'open' THEN
          IF OLD.close_kind IS DISTINCT FROM 'resolved' OR NEW.reopen_count <> OLD.reopen_count + 1 OR NEW.reopen_reason_vi IS NULL THEN
            RAISE EXCEPTION 'care ticket % can only be reopened from resolved, once, with a reason', OLD.id USING ERRCODE = 'DX409';
          END IF;
        ELSIF NEW.close_kind IS DISTINCT FROM OLD.close_kind OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
           OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
       OR (NEW.resolution_proof_vi IS DISTINCT FROM OLD.resolution_proof_vi AND NEW.resolution_proof_vi IS DISTINCT FROM '[Đã xoá theo yêu cầu của khách]') THEN
          RAISE EXCEPTION 'care ticket % is closed', OLD.id USING ERRCODE = 'DX409';
        END IF;
      END IF;
      RETURN NEW;
    END $fn$;
    CREATE OR REPLACE TRIGGER care_tickets_guard BEFORE UPDATE ON platform.care_tickets
      FOR EACH ROW EXECUTE FUNCTION platform.care_tickets_guard();
    CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.care_tickets
      FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

    ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS care_ticket_id uuid NULL REFERENCES platform.care_tickets(id);
    CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_one_open_per_care_ticket ON platform.staff_tasks (care_ticket_id)
      WHERE status <> 'done' AND care_ticket_id IS NOT NULL;
  END IF;
END $$;

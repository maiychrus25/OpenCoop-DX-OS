-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Agentic layer (milestone M1a): runs, proposals, settings and row-level audit triggers. Idempotent.
CREATE SCHEMA IF NOT EXISTS platform AUTHORIZATION agrimarket;

CREATE TABLE IF NOT EXISTS platform.agent_runs (
  id             uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code       text          NOT NULL,
  agent          text          NOT NULL,
  trigger        text          NOT NULL CHECK (trigger IN ('schedule', 'event', 'manual', 'message')),
  started_at     timestamptz   NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  status         text          NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed', 'skipped')),
  provider       text,
  model          text,
  tokens_in      integer,
  tokens_out     integer,
  cost_estimate  numeric(12,4),
  error          text,
  prompt_version text,
  input_hash     text
);
-- M5: a chat request runs A7 with trigger 'message'. Re-create the named check on databases made before M5.
ALTER TABLE platform.agent_runs DROP CONSTRAINT IF EXISTS agent_runs_trigger_check;
ALTER TABLE platform.agent_runs ADD CONSTRAINT agent_runs_trigger_check
  CHECK (trigger IN ('schedule', 'event', 'manual', 'message'));


CREATE TABLE IF NOT EXISTS platform.agent_proposals (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code         text        NOT NULL,
  run_id           uuid        REFERENCES platform.agent_runs(id),
  agent            text        NOT NULL,
  kind             text        NOT NULL,
  payload          jsonb       NOT NULL,
  reason_vi        text        NOT NULL,
  evidence         jsonb       NOT NULL,
  confidence       real,
  risk             text        NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  status           text        NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'executed', 'failed', 'rejected', 'expired', 'stale', 'sent_to_staff_app')),
  origin           text        NOT NULL DEFAULT 'agent' CHECK (origin IN ('agent', 'user')),
  requested_by     text,
  dedupe_key       text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  decided_by       text,
  decided_by_name  text,
  decided_at       timestamptz,
  decision_channel text        CHECK (decision_channel IN ('web', 'telegram', 'autopilot')),
  decision_note    text,
  edited_payload   jsonb,
  executed_at      timestamptz,
  result           jsonb
);

-- One open proposal per HTX, kind and dedupe key so retries or repeated runs never duplicate open items.
CREATE UNIQUE INDEX IF NOT EXISTS agent_proposals_one_open
  ON platform.agent_proposals (htx_code, kind, dedupe_key) WHERE status IN ('proposed', 'approved');

CREATE INDEX IF NOT EXISTS agent_proposals_htx_status
  ON platform.agent_proposals (htx_code, status, created_at DESC);

-- Entries (or other subjects) each proposal acts on; a new journal proposal is refused while an open one covers any of them.
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS subject_ids text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS agent_proposals_subject_ids
  ON platform.agent_proposals USING GIN (subject_ids);

CREATE TABLE IF NOT EXISTS platform.agent_settings (
  id             uuid          NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  htx_code       text          NOT NULL,
  agent          text          NOT NULL,
  enabled        boolean       NOT NULL DEFAULT false,
  schedule       text,
  provider       text          NOT NULL DEFAULT 'ollama',
  thresholds     jsonb         NOT NULL DEFAULT '{}',
  monthly_budget numeric(12,2),
  PRIMARY KEY (htx_code, agent)
);

-- Model chosen by the manager for an external provider (M3); null means the provider's default.
ALTER TABLE platform.agent_settings ADD COLUMN IF NOT EXISTS model text;

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.agent_runs
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.agent_proposals
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.agent_settings
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Daily campaign (M7): one campaign per cooperative and Vietnam day, its items in order, and the 18:00 outcomes.
CREATE TABLE IF NOT EXISTS platform.campaigns (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code        text        NOT NULL,
  day             date        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'partial', 'done', 'dropped')),
  goals           jsonb       NOT NULL DEFAULT '[]',
  summary_vi      text        NOT NULL,
  run_id          uuid        NULL REFERENCES platform.agent_runs(id),
  decided_by      text        NULL,
  decided_by_name text        NULL,
  decided_at      timestamptz NULL,
  telegram_sent   boolean     NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (htx_code, day)
);
CREATE TABLE IF NOT EXISTS platform.campaign_items (
  id          uuid    NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  campaign_id uuid    NOT NULL REFERENCES platform.campaigns(id) ON DELETE CASCADE,
  proposal_id uuid    NOT NULL REFERENCES platform.agent_proposals(id) ON DELETE CASCADE,
  position    integer NOT NULL CHECK (position BETWEEN 1 AND 15),
  goal_key    text    NOT NULL,
  target      integer NOT NULL CHECK (target >= 0),
  PRIMARY KEY (campaign_id, proposal_id),
  UNIQUE (campaign_id, position)
);
CREATE TABLE IF NOT EXISTS platform.campaign_outcomes (
  id          uuid    NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  campaign_id uuid        NOT NULL REFERENCES platform.campaigns(id) ON DELETE CASCADE,
  goal_key    text        NOT NULL,
  target      integer     NOT NULL,
  actual      integer     NOT NULL,
  measured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, goal_key)
);

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.campaigns
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.campaign_items
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.campaign_outcomes
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Weekly improvements (M8): A10's proposals for the cooperative's agents and campaigns, their status and their effect.
CREATE TABLE IF NOT EXISTS platform.improvements (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code      text        NOT NULL,
  week          date        NOT NULL,
  kind          text        NOT NULL CHECK (kind IN ('setting', 'process', 'template')),
  metric_key    text        NOT NULL,
  title_vi      text        NOT NULL CHECK (char_length(title_vi) <= 120),
  rationale_vi  text        NOT NULL CHECK (char_length(rationale_vi) <= 600),
  baseline      numeric     NOT NULL,
  evidence      jsonb       NOT NULL,
  proposal_id   uuid        NULL UNIQUE REFERENCES platform.agent_proposals(id),
  status        text        NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'adopted', 'declined', 'measured')),
  decided_by    text        NULL,
  adopted_at    timestamptz NULL,
  effect        jsonb       NOT NULL DEFAULT '{}',
  template      jsonb       NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (htx_code, week, metric_key)
);

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.improvements
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Autonomous mode (M12): one row per cooperative, and the shadow, window and block columns of a proposal.
CREATE TABLE IF NOT EXISTS platform.autopilot (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code                 text        NOT NULL UNIQUE,
  enabled                  boolean     NOT NULL DEFAULT false,
  enabled_by               text        NULL,
  enabled_by_name          text        NULL,
  enabled_at               timestamptz NULL,
  unlocked_kinds           text[]      NOT NULL DEFAULT '{}',
  daily_cap                integer     NOT NULL DEFAULT 50 CHECK (daily_cap BETWEEN 1 AND 50),
  stopped_at               timestamptz NULL,
  stopped_by               text        NULL,
  stop_reason              text        NULL CHECK (stop_reason IN ('manual', 'enabler_lost', 'inactive', 'brake_failures', 'brake_cap', 'brake_blocks', 'brake_volume')),
  last_manager_activity_at timestamptz NULL,
  updated_at               timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS shadow_auto boolean NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS run_at timestamptz NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS run_claimed_at timestamptz NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS blocked_by text NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS blocked_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS agent_proposals_due
  ON platform.agent_proposals (run_at) WHERE run_at IS NOT NULL AND run_claimed_at IS NULL AND status = 'proposed';
-- Re-create the named check on databases made before M12 (the value 'autopilot').
ALTER TABLE platform.agent_proposals DROP CONSTRAINT IF EXISTS agent_proposals_decision_channel_check;
ALTER TABLE platform.agent_proposals ADD CONSTRAINT agent_proposals_decision_channel_check
  CHECK (decision_channel IN ('web', 'telegram', 'autopilot'));

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.autopilot
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Policy layer and drafts (v2 phase 3): the verdicts stored at creation, the sender of a draft and where to answer.
-- The row audit trigger of the table already covers these columns.
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS policy jsonb NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS reply_channel text NULL CHECK (reply_channel IN ('telegram', 'zalo'));
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS source_ref text NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS requested_by_name text NULL;
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS requested_by_role text NULL CHECK (requested_by_role IN ('farmer', 'officer', 'manager', 'accountant'));
CREATE UNIQUE INDEX IF NOT EXISTS agent_proposals_source_ref
  ON platform.agent_proposals (htx_code, source_ref) WHERE source_ref IS NOT NULL;

-- Mini-app factory (M13): a manager's request for an app, its builds, and the files a build keeps. One open request per cooperative.
CREATE TABLE IF NOT EXISTS platform.app_build_requests (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code          text        NOT NULL,
  requested_by      text        NOT NULL,
  requested_by_name text        NULL,
  request_text      text        NOT NULL CHECK (char_length(request_text) BETWEEN 5 AND 500),
  questions         jsonb       NOT NULL DEFAULT '[]',
  answer_text       text        NULL CHECK (char_length(answer_text) <= 1000),
  path              text        NULL CHECK (path IN ('store', 'book', 'build')),
  app_id            text        NULL,
  spec              jsonb       NULL,
  status            text        NOT NULL DEFAULT 'new' CHECK (status IN
    ('new', 'asking', 'routed', 'spec_proposed', 'spec_approved', 'building', 'passed', 'failed', 'installed', 'cancelled')),
  error_vi          text        NULL,
  announced_at      timestamptz NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS app_build_requests_one_active
  ON platform.app_build_requests (htx_code) WHERE status IN ('new', 'asking', 'spec_proposed', 'spec_approved', 'building');

CREATE TABLE IF NOT EXISTS platform.app_builds (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid        NOT NULL REFERENCES platform.app_build_requests(id) ON DELETE CASCADE,
  htx_code    text        NOT NULL,
  app_id      text        NOT NULL,
  version     text        NOT NULL,
  provider    text        NOT NULL,
  rounds      smallint    NOT NULL DEFAULT 0 CHECK (rounds BETWEEN 0 AND 3),
  status      text        NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'passed', 'failed')),
  gates       jsonb       NOT NULL DEFAULT '[]',
  git_tag     text        NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NULL,
  UNIQUE (app_id, version)
);

CREATE TABLE IF NOT EXISTS platform.app_build_files (
  build_id     uuid  NOT NULL REFERENCES platform.app_builds(id) ON DELETE CASCADE,
  name         text  NOT NULL CHECK (name IN ('desktop-light.png', 'desktop-dark.png', 'mobile-light.png', 'mobile-dark.png', 'review.md', 'spec.md')),
  content_type text  NOT NULL,
  bytes        bytea NOT NULL,
  PRIMARY KEY (build_id, name)
);

-- A generated app belongs to one cooperative and comes from a passed build (06-app-store.sql holds owner_htx; the
-- build reference lives here because the builds table is created above).
ALTER TABLE platform.app_catalog ADD COLUMN IF NOT EXISTS build_id uuid NULL REFERENCES platform.app_builds(id);

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.app_build_requests
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.app_builds
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Season strategy (M11): A11's quarterly plan, its warnings and its adoption.
CREATE TABLE IF NOT EXISTS platform.strategy_plans (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code     text        NOT NULL,
  season       text        NOT NULL CHECK (season ~ '^[0-9]{4}-Q[1-4]$'),
  goals        jsonb       NOT NULL,
  priorities   jsonb       NOT NULL,
  initiatives  jsonb       NOT NULL,
  warnings     jsonb       NOT NULL DEFAULT '[]',
  status       text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'adopted', 'superseded')),
  proposal_id  uuid        NULL UNIQUE REFERENCES platform.agent_proposals(id) ON DELETE SET NULL,
  adopted_by   text        NULL,
  adopted_at   timestamptz NULL,
  run_id       uuid        NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (htx_code, season, created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS strategy_plans_one_draft ON platform.strategy_plans (htx_code, season) WHERE status = 'draft';

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.strategy_plans
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Staff tasks (M10): the staff app's roster and attendance, and the staff app's task id on a proposal.
-- A staff.task.create proposal waits in status 'sent_to_staff_app' until the staff app acknowledges it.
ALTER TABLE platform.agent_proposals ADD COLUMN IF NOT EXISTS external_ref text NULL;
ALTER TABLE platform.agent_proposals DROP CONSTRAINT IF EXISTS agent_proposals_status_check;
ALTER TABLE platform.agent_proposals ADD CONSTRAINT agent_proposals_status_check
  CHECK (status IN ('proposed', 'approved', 'executed', 'failed', 'rejected', 'expired', 'stale', 'sent_to_staff_app'));

CREATE TABLE IF NOT EXISTS platform.staff_roster (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code   text        NOT NULL,
  staff_ref  text        NOT NULL,
  name       text        NOT NULL,
  department text        NULL,
  active     boolean     NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (htx_code, staff_ref)
);

CREATE TABLE IF NOT EXISTS platform.staff_attendance (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code    text        NOT NULL,
  day         date        NOT NULL,
  present     integer     NOT NULL CHECK (present >= 0),
  reported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (htx_code, day)
);

CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.staff_roster
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.staff_attendance
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- Food safety and money are never autonomous (ADR 0005): drop stale unlocks.
-- Only money app kinds were unlockable among `app.%` kinds (the others are auto), so every `app.%` entry is a money kind.
UPDATE platform.autopilot
   SET unlocked_kinds = array(SELECT k FROM unnest(unlocked_kinds) AS k
                              WHERE k NOT IN ('harvest.approve', 'journal.approve') AND k NOT LIKE 'app.%')
 WHERE unlocked_kinds && ARRAY['harvest.approve', 'journal.approve']
    OR EXISTS (SELECT 1 FROM unnest(unlocked_kinds) AS k WHERE k LIKE 'app.%');

-- Centralized chat session memory & rolling summary (v2.5 Wave 1).
-- Operational chat logs stay without dxos_audit_row so high-frequency turns do not flood the hash chain.
CREATE TABLE IF NOT EXISTS platform.chat_sessions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code        text        NOT NULL,
  channel         text        NOT NULL CHECK (channel IN ('telegram', 'zalo', 'web')),
  external_user_id text       NOT NULL,
  linked_user_id  text        NULL,
  workflow_kind   text        NOT NULL DEFAULT 'intake' CHECK (workflow_kind IN ('intake', 'sales', 'cs', 'general')),
  status          text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handed_off', 'closed')),
  active_flow     text        NULL,
  active_step     text        NULL,
  collected_slots jsonb       NOT NULL DEFAULT '{}'::jsonb,
  summary         text        NOT NULL DEFAULT '',
  summarized_turn integer     NOT NULL DEFAULT 0 CHECK (summarized_turn >= 0),
  turn_count      integer     NOT NULL DEFAULT 0 CHECK (turn_count >= 0),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
-- The summarizer leases a session for a while, so two overlapping cycles never summarize the same slice twice.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS summary_claimed_at timestamptz NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_sessions_one_open
  ON platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS chat_sessions_unsummarized
  ON platform.chat_sessions (htx_code, last_message_at)
  WHERE (turn_count - summarized_turn) >= 8;

CREATE TABLE IF NOT EXISTS platform.chat_messages (
  id         bigserial   PRIMARY KEY,
  session_id uuid        NOT NULL REFERENCES platform.chat_sessions(id) ON DELETE CASCADE,
  htx_code   text        NOT NULL,
  turn_index integer     NOT NULL CHECK (turn_index >= 1),
  role       text        NOT NULL CHECK (role IN ('user', 'assistant', 'staff')),
  content    text        NOT NULL,
  intent     jsonb       NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, turn_index)
);
CREATE INDEX IF NOT EXISTS chat_messages_session_turn
  ON platform.chat_messages (session_id, turn_index DESC);
-- The daily retention job deletes by cooperative and age.
CREATE INDEX IF NOT EXISTS chat_messages_retention
  ON platform.chat_messages (htx_code, created_at);

-- Customer care (v2.5 Batch 2): a person takes over a customer's sales/cs session, and a session nobody answers is noticed once.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS assigned_to text NULL;
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS handed_off_at timestamptz NULL;
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS summary_parts jsonb NULL;
-- Last customer message of a sales/cs session; idle_notified_at is set when chat.session.idle fires and cleared when the customer writes again.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS last_customer_at timestamptz NULL;
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS idle_notified_at timestamptz NULL;
-- When the customer last entered this care session (deep link or message): picks the cooperative their next message goes to.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS entered_at timestamptz NULL;
-- A customer has one live (open or handed_off) care session per cooperative and channel. Older databases may hold an open
-- session next to a handed_off one (before this index): keep the newest of each key and close the others, then enforce it.
UPDATE platform.chat_sessions s SET status = 'closed', updated_at = now()
WHERE s.workflow_kind IN ('sales', 'cs') AND s.status IN ('open', 'handed_off')
  AND EXISTS (
    SELECT 1 FROM platform.chat_sessions n
    WHERE n.htx_code = s.htx_code AND n.channel = s.channel AND n.external_user_id = s.external_user_id
      AND n.workflow_kind = s.workflow_kind AND n.status IN ('open', 'handed_off')
      AND (n.created_at, n.id::text) > (s.created_at, s.id::text)
  );
CREATE UNIQUE INDEX IF NOT EXISTS chat_sessions_one_live_care
  ON platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind)
  WHERE workflow_kind IN ('sales', 'cs') AND status IN ('open', 'handed_off');
CREATE INDEX IF NOT EXISTS chat_sessions_care_list
  ON platform.chat_sessions (htx_code, status, last_message_at DESC)
  WHERE workflow_kind IN ('sales', 'cs');
CREATE INDEX IF NOT EXISTS chat_sessions_idle_scan
  ON platform.chat_sessions (htx_code, last_customer_at)
  WHERE status IN ('open', 'handed_off') AND last_customer_at IS NOT NULL AND idle_notified_at IS NULL;

-- Customer care requests: a customer's sentence waiting for agent A13, claimed like platform.assistant_requests. The text is blanked once done.
CREATE TABLE IF NOT EXISTS platform.care_requests (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code    text        NOT NULL,
  session_id  uuid        NOT NULL REFERENCES platform.chat_sessions(id) ON DELETE CASCADE,
  text        text        NOT NULL CHECK (char_length(text) <= 1000),
  grounding   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  status      text        NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'claimed', 'done', 'failed', 'expired')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz NULL,
  finished_at timestamptz NULL,
  attempts    int         NOT NULL DEFAULT 0
);
-- A request is claimed at most 3 times, so it can never cycle more often. A claim that finds the local model busy is put back with `requeue`, which gives the attempt back.
ALTER TABLE platform.care_requests ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS care_requests_htx_status
  ON platform.care_requests (htx_code, status, created_at);

-- Core operations that n8n workflows of plugins call (v2.5 batch 2): one row per (op, cooperative, subject, Vietnam day),
-- so an event delivered twice, or a schedule that fires twice, does its work once. `care.feedback_asked` rows mark a session already asked.
CREATE TABLE IF NOT EXISTS platform.workflow_core_runs (
  op         text        NOT NULL,
  htx_code   text        NOT NULL,
  subject    text        NOT NULL,
  day        date        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (op, htx_code, subject, day)
);
CREATE INDEX IF NOT EXISTS workflow_core_runs_subject ON platform.workflow_core_runs (op, htx_code, subject);
-- Run ledger (WP12-02): status, attempts, lease, notification steps done, dead letter. Same statements as the Prisma migration
-- 20261204071000_workflow_outbox_dlq_and_care_ticket_link; an old row or a marker reads as status 'done'.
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

-- A customer who told the shop to stop (the /dung command): no proactive message (care.feedback_request) reaches them again.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS care_opt_out boolean NOT NULL DEFAULT false;
-- Why a care chat went to a person (v2.5 Batch 4); written with status='handed_off', cleared by release.
ALTER TABLE platform.chat_sessions ADD COLUMN IF NOT EXISTS handoff_reason text NULL;
ALTER TABLE platform.chat_sessions DROP CONSTRAINT IF EXISTS chat_sessions_handoff_reason_check;
ALTER TABLE platform.chat_sessions ADD CONSTRAINT chat_sessions_handoff_reason_check
  CHECK (handoff_reason IS NULL OR handoff_reason IN ('complaint', 'health', 'needs_human', 'timeout', 'guard_refused', 'send_failed', 'staff_takeover'));

-- Staff tasks (v2.5 Batch 4): the work A8 and the chat handoffs give to a person. Approving staff.task.create inserts a row;
-- the staff app's sync routes read the roster rows. The Prisma migration 20261202150000_staff_tasks holds the same statements
-- for existing databases, plus the backfill of the proposals already sent to the staff app.
CREATE TABLE IF NOT EXISTS platform.staff_tasks (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code           text        NOT NULL,
  title_vi           text        NOT NULL CHECK (char_length(title_vi) BETWEEN 1 AND 120),
  note_vi            text        NULL CHECK (note_vi IS NULL OR char_length(note_vi) <= 500),
  due_date           date        NOT NULL,
  assignee_kind      text        NOT NULL CHECK (assignee_kind IN ('user', 'roster')),
  assignee_ref       text        NOT NULL,
  assignee_name      text        NOT NULL CHECK (char_length(assignee_name) BETWEEN 1 AND 80),
  status             text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done')),
  source_kind        text        NOT NULL,
  source_session_id  uuid        NULL,
  source_proposal_id uuid        NULL,
  proposal_id        uuid        NOT NULL UNIQUE,
  external_ref       text        NULL,
  closed_reason      text        NULL CHECK (closed_reason IN ('done', 'source_closed', 'handed_to_staff_app')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz NULL,
  done_at            timestamptz NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'done') = (closed_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS staff_tasks_assignee ON platform.staff_tasks (htx_code, status, assignee_kind, assignee_ref);
CREATE INDEX IF NOT EXISTS staff_tasks_source_session ON platform.staff_tasks (source_session_id) WHERE status <> 'done';

-- WP05-02: the "5 RÕ" fields of a pilot step task, one open task per subject, and the wait for acceptance. All additive: a row
-- written before this change keeps NULLs and needs_acceptance = false, so every existing flow behaves as before. The Prisma migration
-- 20261204061000_step_owners_and_task_acceptance holds the same statements (with the rollback) for existing databases.
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS step_code text NULL CHECK (step_code IN ('S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'));
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS subject_kind text NULL CHECK (subject_kind IN ('settlement_period', 'member_settlement', 'fresh_leaf_ticket'));
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS subject_id text NULL;
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS needs_acceptance boolean NOT NULL DEFAULT false;
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS submitted_at timestamptz NULL;
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS outcome_vi text NULL CHECK (outcome_vi IS NULL OR char_length(outcome_vi) <= 300);
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS goal_key text NULL;
-- Whether the content of the task is real, synthetic or without enough evidence (DataProvenance). NULL = not stated; never back-filled, never defaulted to 'real'.
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS data_status text NULL CHECK (data_status IN ('real', 'synthetic', 'insufficient_evidence'));
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS goal_plan_id uuid NULL REFERENCES platform.strategy_plans(id);
ALTER TABLE platform.staff_tasks DROP CONSTRAINT IF EXISTS staff_tasks_subject_check;
ALTER TABLE platform.staff_tasks ADD CONSTRAINT staff_tasks_subject_check
  CHECK ((subject_kind IS NULL) = (subject_id IS NULL) AND (subject_id IS NULL OR step_code IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_one_open_per_subject ON platform.staff_tasks (htx_code, step_code, subject_kind, subject_id)
  WHERE status <> 'done' AND subject_id IS NOT NULL;

-- The only moves: open -> in_progress, and open|in_progress -> done. A done task stays done and keeps its assignee.
-- A task that needs acceptance is done only after it was submitted (the web service decides who may close it; this is the order check),
-- except when its source closed.
CREATE OR REPLACE FUNCTION platform.staff_tasks_guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.status = 'done' AND (NEW.status <> 'done' OR NEW.assignee_ref <> OLD.assignee_ref OR NEW.assignee_kind <> OLD.assignee_kind) THEN
    RAISE EXCEPTION 'staff task % is done', OLD.id USING ERRCODE = 'DX409';
  END IF;
  IF OLD.status = 'in_progress' AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'staff task % cannot go back to open', OLD.id USING ERRCODE = 'DX409';
  END IF;
  -- Whether a task needs acceptance is fixed when it is written.
  IF NEW.needs_acceptance IS DISTINCT FROM OLD.needs_acceptance THEN
    RAISE EXCEPTION 'staff task % cannot change whether it needs acceptance', OLD.id USING ERRCODE = 'DX409';
  END IF;
  IF NEW.status = 'done' AND OLD.status <> 'done' AND OLD.needs_acceptance AND NEW.submitted_at IS NULL
     AND NEW.closed_reason IS DISTINCT FROM 'source_closed' THEN
    RAISE EXCEPTION 'staff task % needs acceptance before it is done', OLD.id USING ERRCODE = 'DX409';
  END IF;
  -- A submitted task keeps the person who submitted it: a task that changes hands must be submitted again by its new assignee.
  IF NEW.submitted_at IS NOT NULL AND (NEW.assignee_ref <> OLD.assignee_ref OR NEW.assignee_kind <> OLD.assignee_kind) THEN
    RAISE EXCEPTION 'staff task % cannot change hands while it is submitted', OLD.id USING ERRCODE = 'DX409';
  END IF;
  RETURN NEW;
END $fn$;
CREATE OR REPLACE TRIGGER staff_tasks_guard BEFORE UPDATE ON platform.staff_tasks
  FOR EACH ROW EXECUTE FUNCTION platform.staff_tasks_guard();
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.staff_tasks
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- WP09-02 (first half): one ticket per hand-off episode of a care conversation, and the link from a staff task to it. Nothing writes a
-- ticket unless DXOS_CARE_TICKETS is on. The Prisma migration 20261204071500_care_ticket_lifecycle holds the same statements (with the
-- rollback) for existing databases. The columns for pause, reopen and the customer score are not set by any code path yet. With the switch off
-- the task insert names neither the table nor the column; the only statement left is the erasure of a customer's proof text, which asks to_regclass first
-- and so also runs on a database without the table.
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
  reopen_reason_code      text        NULL CHECK (reopen_reason_code IS NULL OR reopen_reason_code IN ('not_resolved', 'customer_returned', 'closed_by_mistake', 'other')),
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

-- A ticket's id and creation time never change. A set score never changes, nor does the time it was recorded. A closed ticket keeps its whole
-- history: only feedback_asked_at, the score (once), csat_recorded_at (with it) and updated_at may change on it, and the proof only to the erasure
-- placeholder (when the customer is erased). A reopen (closed to open, from `resolved` only) is counted once, needs a reason code, and may change
-- only what a reopen is: the opening time, and the answer, pause and close columns back to empty; the owner, source, previous ticket, data status
-- and everything about the score stay as they were. The cooperative and the session of a ticket never change.
CREATE OR REPLACE FUNCTION platform.care_tickets_guard() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'care ticket % cannot change id or creation time', OLD.id USING ERRCODE = 'DX409';
  END IF;
  IF NEW.htx_code <> OLD.htx_code OR NEW.session_id <> OLD.session_id THEN
    RAISE EXCEPTION 'care ticket % cannot change cooperative or session', OLD.id USING ERRCODE = 'DX409';
  END IF;
  IF OLD.csat_score IS NOT NULL AND (NEW.csat_score IS DISTINCT FROM OLD.csat_score OR NEW.csat_recorded_at IS DISTINCT FROM OLD.csat_recorded_at) THEN
    RAISE EXCEPTION 'care ticket % already has a score', OLD.id USING ERRCODE = 'DX409';
  END IF;
  IF OLD.status = 'closed' THEN
    IF NEW.status = 'open' THEN
      IF OLD.close_kind IS DISTINCT FROM 'resolved' OR NEW.reopen_count <> OLD.reopen_count + 1 OR NEW.reopen_reason_code IS NULL THEN
        RAISE EXCEPTION 'care ticket % can only be reopened from resolved, once, with a reason', OLD.id USING ERRCODE = 'DX409';
      END IF;
      IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR NEW.source_channel IS DISTINCT FROM OLD.source_channel
         OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.previous_ticket_id IS DISTINCT FROM OLD.previous_ticket_id
         OR NEW.data_status IS DISTINCT FROM OLD.data_status OR NEW.feedback_asked_at IS DISTINCT FROM OLD.feedback_asked_at
         OR NEW.csat_score IS DISTINCT FROM OLD.csat_score OR NEW.csat_recorded_at IS DISTINCT FROM OLD.csat_recorded_at
         OR (NEW.first_response_at IS NOT NULL AND NEW.first_response_at IS DISTINCT FROM OLD.first_response_at)
         OR (NEW.paused_at IS NOT NULL AND NEW.paused_at IS DISTINCT FROM OLD.paused_at)
         OR (NEW.paused_business_minutes <> 0 AND NEW.paused_business_minutes <> OLD.paused_business_minutes)
         OR (NEW.closed_by IS NOT NULL AND NEW.closed_by IS DISTINCT FROM OLD.closed_by)
         OR NEW.closed_at IS NOT NULL OR NEW.close_kind IS NOT NULL OR (NEW.resolution_proof_vi IS NOT NULL AND NEW.resolution_proof_vi IS DISTINCT FROM OLD.resolution_proof_vi) THEN
        RAISE EXCEPTION 'care ticket % reopen may change only what a reopen is', OLD.id USING ERRCODE = 'DX409';
      END IF;
    ELSIF NEW.close_kind IS DISTINCT FROM OLD.close_kind OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
       OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
       OR (NEW.resolution_proof_vi IS DISTINCT FROM OLD.resolution_proof_vi AND NEW.resolution_proof_vi IS DISTINCT FROM '[Đã xoá theo yêu cầu của khách]')
       OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
       OR NEW.first_response_at IS DISTINCT FROM OLD.first_response_at
       OR NEW.source_channel IS DISTINCT FROM OLD.source_channel OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.previous_ticket_id IS DISTINCT FROM OLD.previous_ticket_id
       OR NEW.reopen_count IS DISTINCT FROM OLD.reopen_count OR NEW.reopen_reason_code IS DISTINCT FROM OLD.reopen_reason_code
       OR NEW.paused_at IS DISTINCT FROM OLD.paused_at OR NEW.paused_business_minutes IS DISTINCT FROM OLD.paused_business_minutes
       OR NEW.data_status IS DISTINCT FROM OLD.data_status THEN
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

-- WP06-02 (note to task): priority and source_id of a task, one task per (cooperative, source_kind, source_id). Same statements as migration
-- 20261204081200_staff_task_note_source (with the rollback). Nullable and additive; staff_tasks_guard() reads neither column.
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS priority text NULL CHECK (priority IN ('must', 'should', 'could', 'wont'));
ALTER TABLE platform.staff_tasks ADD COLUMN IF NOT EXISTS source_id text NULL CHECK (source_id IS NULL OR char_length(source_id) BETWEEN 1 AND 80);
CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_one_per_source ON platform.staff_tasks (htx_code, source_kind, source_id) WHERE source_id IS NOT NULL;

-- WP19-02 S2: trace columns (same statements as migration 20261204073000_agent_registry_correlation_and_outcomes).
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

-- WP21-02 (S5): the budget and cost columns of platform.agent_runs; the same statements as migration 20261204073100_agent_run_budget_and_cost.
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

-- WP06-02: personal quick notes, one row per note, private to (cooperative, user, role in use). Written only when DXOS_QUICK_NOTES is on.
-- The same statements as migration 20261204081000_user_quick_notes. Nothing is hard-deleted: the API's DELETE sets triage_state = 'archived'.
-- linked_task_id is empty until the later note-to-task slice; it has no foreign key, so no task delete can touch a note. Free text (content, tags)
-- is masked in the audit log (audit.redact_row, 03-audit-triggers.sql).
CREATE OR REPLACE FUNCTION platform.quick_note_tags_valid(tags text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $fn$
  SELECT cardinality(tags) <= 5 AND coalesce((SELECT bool_and(t IS NOT NULL AND char_length(btrim(t)) BETWEEN 1 AND 32) FROM unnest(tags) AS t), true)
$fn$;
CREATE TABLE IF NOT EXISTS platform.user_quick_notes (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  htx_code       text        NOT NULL,
  owner_user_id  text        NOT NULL,
  owner_role     text        NOT NULL CHECK (owner_role IN ('manager', 'officer', 'accountant')),
  content        text        NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 1000),
  tags           text[]      NOT NULL DEFAULT '{}' CHECK (platform.quick_note_tags_valid(tags)),
  triage_state   text        NOT NULL DEFAULT 'inbox' CHECK (triage_state IN ('inbox', 'triaged', 'waiting', 'converted', 'archived')),
  linked_task_id uuid        NULL,
  data_status    text        NOT NULL CHECK (data_status IN ('real', 'synthetic', 'insufficient_evidence')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_quick_notes_owner ON platform.user_quick_notes (htx_code, owner_user_id, owner_role, updated_at DESC);
CREATE OR REPLACE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON platform.user_quick_notes
  FOR EACH ROW EXECUTE FUNCTION audit.capture_row();

-- WP10-02: the DX Journey (Assessment -> Pain -> Quick Win -> Review), one append-only row per step, cycle after cycle. Written only when
-- DXOS_DX_JOURNEY is on. The same statements as migration 20261204084000_dx_journey_records. A trigger refuses UPDATE and DELETE; the stage
-- columns are tied to their stage by CHECKs (a column of another stage is NULL). The five _vi texts are masked in the audit log
-- (audit.redact_row, 03-audit-triggers.sql). No foreign keys: the snapshot (core) and the task are checked by the service, per cooperative.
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

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { FEEDBACK_ASKED_OP, MAX_RUN_ATTEMPTS, RUN_LEASE_SECONDS } from '@/domain/workflow-core/ops'
import type { CareSessionFacts, DayDigest, DemandSignals, OutboxEventFacts, DueRun, RunClaim, RunMeta, RunOutcome, WorkflowCoreStore, WorkflowRunKey } from '@/domain/workflow-core/ops'
import { CUSTOMER_CARE_AGENT } from '@/domain/agent/settings'
import { demandCounts } from '@/infrastructure/db/workflow-core/demand-signals'
import { prisma } from '@/infrastructure/db/prisma.client'

/** The most runs one sweep may take, whatever the caller asks. */
export const DUE_RUNS_MAX = 50
const DIGEST_LINES = 5
const DIGEST_LINE_MAX = 110

/** Raw SQL over `platform.workflow_core_runs` and the care tables; every query is scoped by `htx_code`. */
export class PostgresWorkflowCoreStore implements WorkflowCoreStore {
  async claim(key: WorkflowRunKey, meta: RunMeta, leaseSeconds = RUN_LEASE_SECONDS): Promise<RunClaim | null> {
    // A run that is done, dead, dismissed or leased, and a row of an older build (no status, read as done), is not taken: the caller answers duplicate.
    const rows = await prisma.$queryRaw<{ attempts: number; effects_done: number }[]>`
      INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day, status, attempts, lease_until, event_id, app_id, app_version)
      VALUES (${key.op}, ${key.htxCode}, ${key.subject}, ${key.day}::date, 'running', 1, now() + make_interval(secs => ${leaseSeconds}::double precision),
              ${meta.eventId}::bigint, ${meta.appId}, (SELECT version FROM platform.installed_apps WHERE id = ${meta.appId}))
      ON CONFLICT (op, htx_code, subject, day) DO UPDATE
        SET status = 'running', attempts = platform.workflow_core_runs.attempts + 1, lease_until = EXCLUDED.lease_until,
            next_attempt_at = NULL, finished_at = NULL, error_code = NULL, outcome_reason = NULL, updated_at = now()
        WHERE platform.workflow_core_runs.status IN ('skipped', 'limited', 'failed')
           OR (platform.workflow_core_runs.status = 'running' AND platform.workflow_core_runs.lease_until < now())
      RETURNING attempts, effects_done
    `
    return rows[0] ? { attempt: rows[0].attempts, effectsDone: rows[0].effects_done } : null
  }

  async markEffect(key: WorkflowRunKey, attempt: number, effectsDone: number): Promise<boolean> {
    const n = await prisma.$executeRaw`
      UPDATE platform.workflow_core_runs SET effects_done = ${effectsDone}::smallint, updated_at = now()
      WHERE op = ${key.op} AND htx_code = ${key.htxCode} AND subject = ${key.subject} AND day = ${key.day}::date
        AND attempts = ${attempt} AND status = 'running'
    `
    return n === 1
  }

  async finish(key: WorkflowRunKey, attempt: number, outcome: RunOutcome): Promise<boolean> {
    const reason = outcome.status === 'done' ? null : outcome.reason
    // A limited run may be tried again in 15 minutes; a redelivery does not wait for that (the claim takes it at once).
    const n = await prisma.$executeRaw`
      UPDATE platform.workflow_core_runs
      SET status = ${outcome.status}::text, outcome_reason = ${reason}, lease_until = NULL, finished_at = now(), updated_at = now(),
          next_attempt_at = CASE WHEN ${outcome.status}::text = 'limited' THEN now() + interval '15 minutes' ELSE NULL END
      WHERE op = ${key.op} AND htx_code = ${key.htxCode} AND subject = ${key.subject} AND day = ${key.day}::date
        AND attempts = ${attempt} AND status = 'running'
    `
    return n === 1
  }

  async fail(key: WorkflowRunKey, attempt: number, errorCode: string): Promise<'failed' | 'dead_letter' | 'fenced'> {
    const rows = await prisma.$queryRaw<{ status: 'failed' | 'dead_letter' }[]>`
      UPDATE platform.workflow_core_runs
      SET failures = failures + 1,
          status = CASE WHEN failures + 1 >= ${MAX_RUN_ATTEMPTS} THEN 'dead_letter' ELSE 'failed' END,
          error_code = ${errorCode}, lease_until = NULL, finished_at = now(), updated_at = now(),
          next_attempt_at = CASE WHEN failures + 1 >= ${MAX_RUN_ATTEMPTS} THEN NULL
                                 ELSE now() + least(interval '2 hours', interval '5 minutes' * power(2, failures)) END
      WHERE op = ${key.op} AND htx_code = ${key.htxCode} AND subject = ${key.subject} AND day = ${key.day}::date
        AND attempts = ${attempt} AND status = 'running'
      RETURNING status
    `
    return rows[0]?.status ?? 'fenced'
  }

  async claimMarker(key: WorkflowRunKey): Promise<boolean> {
    // The column defaults make this row status 'done', attempts 1: never claimed again, exactly as before the ledger.
    const rows = await prisma.$queryRaw<{ op: string }[]>`
      INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day)
      VALUES (${key.op}, ${key.htxCode}, ${key.subject}, ${key.day}::date)
      ON CONFLICT DO NOTHING
      RETURNING op
    `
    return rows.length === 1
  }

  async dueRuns(htxCode: string, limit: number): Promise<DueRun[]> {
    const capped = Math.min(Math.max(Math.trunc(limit), 1), DUE_RUNS_MAX)
    const rows = await prisma.$queryRaw<{ op: string; htx_code: string; subject: string; day: string; event_id: bigint | null; app_id: string | null }[]>`
      SELECT op, htx_code, subject, day::text AS day, event_id, app_id
      FROM platform.workflow_core_runs
      WHERE htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP}
        AND ((status IN ('failed', 'limited') AND next_attempt_at <= now()) OR (status = 'running' AND lease_until < now()))
      ORDER BY next_attempt_at NULLS FIRST, created_at
      LIMIT ${capped}
    `
    return rows.map((r) => ({ op: r.op, htxCode: r.htx_code, subject: r.subject, day: r.day, eventId: r.event_id === null ? null : Number(r.event_id), appId: r.app_id }))
  }

  async release(key: WorkflowRunKey): Promise<void> {
    await prisma.$executeRaw`
      DELETE FROM platform.workflow_core_runs
      WHERE op = ${key.op} AND htx_code = ${key.htxCode} AND subject = ${key.subject} AND day = ${key.day}::date
    `
  }

  async careHtxCodes(): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ htx_code: string }[]>`
      SELECT htx_code FROM platform.agent_settings WHERE agent = ${CUSTOMER_CARE_AGENT} AND enabled ORDER BY htx_code
    `
    return rows.map((r) => r.htx_code)
  }

  async careSession(htxCode: string, sessionId: string): Promise<CareSessionFacts | null> {
    const rows = await prisma.$queryRaw<
      { id: string; status: CareSessionFacts['status']; channel: CareSessionFacts['channel']; external_user_id: string; assigned_to: string | null; last_message_at: Date; last_role: CareSessionFacts['lastRole'] }[]
    >`
      SELECT id::text AS id, status, channel, external_user_id, assigned_to, last_message_at,
             (SELECT m.role FROM platform.chat_messages m WHERE m.session_id = chat_sessions.id ORDER BY m.turn_index DESC LIMIT 1) AS last_role
      FROM platform.chat_sessions
      WHERE id = ${sessionId}::uuid AND htx_code = ${htxCode} AND workflow_kind IN ('sales', 'cs')
    `
    const r = rows[0]
    return r ? { id: r.id, status: r.status, channel: r.channel, externalUserId: r.external_user_id, assignedTo: r.assigned_to, lastMessageAt: r.last_message_at, lastRole: r.last_role } : null
  }

  async findEvent(eventId: number): Promise<OutboxEventFacts | null> {
    const rows = await prisma.$queryRaw<{ topic: string; htx_code: string | null; subject: string | null; payload: Record<string, unknown> | null }[]>`
      SELECT topic, htx_code, subject, payload FROM core.outbox WHERE id = ${eventId}::bigint
    `
    const r = rows[0]
    return r ? { topic: r.topic, htxCode: r.htx_code, subject: r.subject, payload: r.payload ?? {} } : null
  }

  async customerOptedOut(htxCode: string, channel: string, externalUserId: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM platform.chat_sessions
      WHERE htx_code = ${htxCode} AND channel = ${channel} AND external_user_id = ${externalUserId} AND care_opt_out LIMIT 1
    `
    return rows.length > 0
  }

  async wasAsked(htxCode: string, sessionId: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM platform.workflow_core_runs WHERE op = ${FEEDBACK_ASKED_OP} AND htx_code = ${htxCode} AND subject = ${sessionId} LIMIT 1
    `
    return rows.length > 0
  }

  async htxName(htxCode: string): Promise<string | null> {
    const rows = await prisma.$queryRaw<{ name: string }[]>`SELECT name FROM htx_profiles WHERE htx_code = ${htxCode} LIMIT 1`
    return rows[0]?.name ?? null
  }

  async memberRoles(htxCode: string, userId: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<{ roles: string[] }[]>`
      SELECT m.roles FROM htx_memberships m JOIN htx_profiles p ON p.id = m.htx_profile_id
      WHERE p.htx_code = ${htxCode} AND m.keycloak_user_id = ${userId} LIMIT 1
    `
    return rows[0]?.roles ?? []
  }

  async dayDigest(htxCode: string, since: Date): Promise<DayDigest> {
    const counts = await prisma.$queryRaw<{ sessions: number; waiting: number }[]>`
      SELECT count(*) FILTER (WHERE last_message_at >= ${since})::int AS sessions,
             count(*) FILTER (WHERE status IN ('open', 'handed_off') AND idle_notified_at IS NOT NULL)::int AS waiting
      FROM platform.chat_sessions WHERE htx_code = ${htxCode} AND workflow_kind IN ('sales', 'cs')
    `
    const parts = await prisma.$queryRaw<{ summary_parts: Record<string, unknown> }[]>`
      SELECT summary_parts FROM platform.chat_sessions
      WHERE htx_code = ${htxCode} AND workflow_kind IN ('sales', 'cs') AND last_message_at >= ${since} AND summary_parts IS NOT NULL
      ORDER BY last_message_at DESC LIMIT ${DIGEST_LINES}
    `
    const lines = parts.map((p) => digestLine(p.summary_parts)).filter((l): l is string => l !== null)
    return { sessions: counts[0]?.sessions ?? 0, waiting: counts[0]?.waiting ?? 0, lines }
  }

  async demandSignals(htxCode: string, since: Date, until: Date = new Date()): Promise<DemandSignals> {
    return demandCounts(htxCode, since, until)
  }
}

/** "topic: request" from the four-part summary; null when the summary has neither. */
export function digestLine(parts: Record<string, unknown>): string | null {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const topic = text(parts.chu_de)
  const request = text(parts.yeu_cau)
  const line = topic && request ? `${topic}: ${request}` : topic || request
  return line ? line.slice(0, DIGEST_LINE_MAX) : null
}

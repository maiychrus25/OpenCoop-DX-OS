// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { FEEDBACK_ASKED_OP } from '@/domain/workflow-core/ops'
import { correlationIdOf, RUN_STATUSES, type ParsedCorrelation, type RunStatus, type RunView, type TriageAction, type TriageReasonCode } from '@/domain/workflow-core/run-view'
import { prisma } from '@/infrastructure/db/prisma.client'

export const RUN_PAGE_SIZE = 50

/** The position after the last run of a page. `createdAt` is the database's own text (microseconds), never a JS Date, which would round to milliseconds. */
export type RunCursorKey = { createdAt: string; op: string; subject: string; day: string }

type RunRow = {
  id: string | null
  op: string
  subject: string
  day: string
  event_id: bigint | null
  status: RunStatus
  attempts: number
  effects_done: number
  outcome_reason: string | null
  error_code: string | null
  app_id: string | null
  app_version: string | null
  created_at: Date
  updated_at: Date
  finished_at: Date | null
  next_attempt_at: Date | null
  created_at_raw: string
}

const RUN_COLUMNS = Prisma.sql`
  id::text AS id, op, subject, day::text AS day, event_id, status, attempts, effects_done, outcome_reason, error_code, app_id, app_version,
  created_at, updated_at, finished_at, next_attempt_at, created_at::text AS created_at_raw`

function toView(r: RunRow): RunView {
  const eventId = r.event_id === null ? null : Number(r.event_id)
  return {
    id: r.id,
    op: r.op,
    correlationId: correlationIdOf({ eventId, op: r.op, day: r.day, subject: r.subject }),
    eventId,
    day: r.day,
    status: r.status,
    attempts: r.attempts,
    effectsDone: r.effects_done,
    reason: r.outcome_reason,
    errorCode: r.error_code,
    appId: r.app_id,
    appVersion: r.app_version,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    finishedAt: r.finished_at?.toISOString() ?? null,
    nextAttemptAt: r.next_attempt_at?.toISOString() ?? null,
  }
}

export type TraceResult = {
  trigger: { eventId: number; topic: string; occurredAt: string } | null
  deliveries: { consumer: string; failed: { attempts: number; errorClass: string; statusCode: number | null; failedAt: string } | null }[]
  runs: RunView[]
}

export type TriageResult = { outcome: 'triaged'; statusBefore: RunStatus; op: string } | { outcome: 'not_found' } | { outcome: 'not_triageable' }

/**
 * Raw SQL over `platform.workflow_core_runs`, `core.outbox` and `platform.installed_apps`; every query is scoped by `htx_code` taken from the session.
 * A `care.feedback_asked` marker is a run-once mark, not a run: no query here lists, counts or changes one. No query reads an error text
 * (`core.outbox_failures.last_error` is never selected).
 */
export class PostgresWorkflowRunStore {
  /** Newest first. Order and cursor use the primary key as the tie-break, so two runs with the same `created_at` never repeat or vanish across pages. */
  async list(htxCode: string, filter: { status?: RunStatus; op?: string; after?: RunCursorKey; limit?: number }): Promise<{ items: RunView[]; next: RunCursorKey | null }> {
    const limit = filter.limit ?? RUN_PAGE_SIZE
    const status = filter.status ? Prisma.sql`AND status = ${filter.status}` : Prisma.empty
    const op = filter.op ? Prisma.sql`AND op = ${filter.op}` : Prisma.empty
    const after = filter.after
      ? Prisma.sql`AND (created_at, op, subject, day) < (${filter.after.createdAt}::timestamptz, ${filter.after.op}, ${filter.after.subject}, ${filter.after.day}::date)`
      : Prisma.empty
    const rows = await prisma.$queryRaw<RunRow[]>(Prisma.sql`
      SELECT ${RUN_COLUMNS}
      FROM platform.workflow_core_runs
      WHERE htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP} ${status} ${op} ${after}
      ORDER BY created_at DESC, op DESC, subject DESC, day DESC
      LIMIT ${limit + 1}
    `)
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return { items: page.map(toView), next: rows.length > limit && last ? { createdAt: last.created_at_raw, op: last.op, subject: last.subject, day: last.day } : null }
  }

  /** The runs of one correlation, with the outbox event and its deliveries for an outbox correlation. Null when the correlation is not this cooperative's. */
  async trace(htxCode: string, correlation: ParsedCorrelation): Promise<TraceResult | null> {
    if (correlation.kind === 'row') {
      const rows = await prisma.$queryRaw<RunRow[]>`
        SELECT ${RUN_COLUMNS} FROM platform.workflow_core_runs
        WHERE htx_code = ${htxCode} AND op = ${correlation.op} AND op <> ${FEEDBACK_ASKED_OP} AND day = ${correlation.day}::date AND subject = ${correlation.subject}`
      return rows.length === 0 ? null : { trigger: null, deliveries: [], runs: rows.map(toView) }
    }
    if (correlation.kind === 'schedule') {
      const rows = await prisma.$queryRaw<RunRow[]>`
        SELECT ${RUN_COLUMNS} FROM platform.workflow_core_runs
        WHERE htx_code = ${htxCode} AND op = ${correlation.op} AND op <> ${FEEDBACK_ASKED_OP} AND day = ${correlation.day}::date AND event_id IS NULL AND subject = ${correlation.op === 'care.daily_digest' ? 'digest' : 'demand'}
        ORDER BY created_at DESC LIMIT ${RUN_PAGE_SIZE}`
      return rows.length === 0 ? null : { trigger: null, deliveries: [], runs: rows.map(toView) }
    }
    const events = await prisma.$queryRaw<{ topic: string; occurred_at: Date }[]>`
      SELECT topic, occurred_at FROM core.outbox WHERE id = ${correlation.eventId}::bigint AND htx_code = ${htxCode}`
    if (events.length === 0) return null
    const deliveries = await prisma.$queryRaw<{ consumer: string; attempts: number | null; error_class: string | null; status_code: number | null; failed_at: Date | null }[]>`
      SELECT s.name AS consumer, f.attempts, f.error_class, f.status_code, f.failed_at
      FROM core.outbox_subscriptions s
      LEFT JOIN core.outbox_failures f ON f.consumer = s.name AND f.outbox_id = ${correlation.eventId}::bigint
      WHERE s.enabled AND (s.topic_pattern = ${events[0].topic} OR (right(s.topic_pattern, 1) = '*' AND starts_with(${events[0].topic}, left(s.topic_pattern, -1))))
      ORDER BY s.name`
    const runs = await prisma.$queryRaw<RunRow[]>`
      SELECT ${RUN_COLUMNS} FROM platform.workflow_core_runs
      WHERE htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP}
        AND (event_id = ${correlation.eventId}::bigint OR (event_id IS NULL AND subject = ${`event:${correlation.eventId}`}))
      ORDER BY created_at DESC LIMIT ${RUN_PAGE_SIZE}`
    return {
      trigger: { eventId: correlation.eventId, topic: events[0].topic, occurredAt: events[0].occurred_at.toISOString() },
      deliveries: deliveries.map((d) => ({
        consumer: d.consumer,
        failed: d.failed_at ? { attempts: d.attempts ?? 0, errorClass: d.error_class ?? 'unknown', statusCode: d.status_code, failedAt: d.failed_at.toISOString() } : null,
      })),
      runs: runs.map(toView),
    }
  }

  /** Apps that declare workflows, with their version. Reads manifests only; whether an app is enabled for the cooperative is the app repository's rule. */
  async inventory(): Promise<{ appId: string; appName: string; appVersion: string; manifest: Record<string, unknown> }[]> {
    const rows = await prisma.$queryRaw<{ id: string; name: string; version: string; manifest: Record<string, unknown> }[]>`
      SELECT id, name, version, manifest FROM platform.installed_apps
      WHERE jsonb_typeof(manifest -> 'workflows') = 'array' AND jsonb_array_length(manifest -> 'workflows') > 0
      ORDER BY id`
    return rows.map((r) => ({ appId: r.id, appName: r.name, appVersion: r.version, manifest: r.manifest }))
  }

  async metrics(htxCode: string): Promise<{ counts: Record<RunStatus, number>; oldestDueAgeSeconds: number | null }> {
    const rows = await prisma.$queryRaw<{ status: RunStatus; n: number }[]>`
      SELECT status, count(*)::int AS n FROM platform.workflow_core_runs
      WHERE htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP} AND updated_at >= now() - interval '24 hours'
      GROUP BY status`
    const counts = Object.fromEntries(RUN_STATUSES.map((s) => [s, 0])) as Record<RunStatus, number>
    for (const r of rows) counts[r.status] = r.n
    // How long the oldest run that is due now has waited (not limited to the window: a stuck run is exactly what this is for).
    const due = await prisma.$queryRaw<{ age: number | null }[]>`
      SELECT max(extract(epoch FROM now() - CASE WHEN status = 'running' THEN lease_until ELSE next_attempt_at END))::float AS age
      FROM platform.workflow_core_runs
      WHERE htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP}
        AND ((status IN ('failed', 'limited') AND next_attempt_at <= now()) OR (status = 'running' AND lease_until < now()))`
    return { counts, oldestDueAgeSeconds: due[0]?.age == null ? null : Math.floor(due[0].age) }
  }

  /**
   * One transaction: lock the run, then ONE guarded UPDATE (`retry` only from `dead_letter`, `dismiss` from `dead_letter` or `failed`) and one audit
   * event. Two managers at once: the second waits on the lock, finds the new status, writes nothing and gets `not_triageable`. `retry` leaves
   * `failures` as it is, so the one more attempt it grants ends as a dead letter again at its next failure.
   */
  async triage(htxCode: string, runId: string, actorId: string, action: TriageAction, reasonCode: TriageReasonCode): Promise<TriageResult> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actorId}`}, true)`
      const found = await tx.$queryRaw<{ op: string; status: RunStatus }[]>`
        SELECT op, status FROM platform.workflow_core_runs
        WHERE id = ${runId}::uuid AND htx_code = ${htxCode} AND op <> ${FEEDBACK_ASKED_OP} FOR UPDATE`
      if (found.length === 0) return { outcome: 'not_found' as const }
      const { op, status: statusBefore } = found[0]
      const changed =
        action === 'retry'
          ? await tx.$executeRaw`
              UPDATE platform.workflow_core_runs SET status = 'failed', next_attempt_at = now(), updated_at = now()
              WHERE id = ${runId}::uuid AND htx_code = ${htxCode} AND status = 'dead_letter'`
          : await tx.$executeRaw`
              UPDATE platform.workflow_core_runs SET status = 'dismissed', next_attempt_at = NULL, finished_at = now(), updated_at = now()
              WHERE id = ${runId}::uuid AND htx_code = ${htxCode} AND status IN ('dead_letter', 'failed')`
      if (changed !== 1) return { outcome: 'not_triageable' as const }
      // Codes and ids only: nothing a person typed, and no error text.
      const payload = { run_id: runId, op, action, reason_code: reasonCode, status_before: statusBefore, actor: actorId }
      await tx.$executeRaw`SELECT audit.record_event('web', 'workflow.run.triaged', ${runId}, ${JSON.stringify(payload)}::jsonb)`
      return { outcome: 'triaged' as const, statusBefore, op }
    })
  }
}

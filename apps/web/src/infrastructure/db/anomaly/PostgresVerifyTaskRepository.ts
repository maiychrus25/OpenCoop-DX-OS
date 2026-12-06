// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { VERIFY_TASK_KIND, VERIFY_TASK_SOURCE_KIND } from '@/domain/anomaly/verify-task'
import { prisma } from '@/infrastructure/db/prisma.client'

export interface VerifyTaskInput {
  htxCode: string
  /** The acting manager: the actor of the audit rows this transaction writes. */
  userId: string
  hypothesisId: string
  proposalId: string
  titleVi: string
  /** The fixed "done when" sentence: stored in the task's `note_vi`. */
  doneWhenVi: string
  dueDate: string
  assigneeId: string
  assigneeName: string
  dataStatus: 'real' | 'synthetic'
}

/** `created`: a task row was written. `exists`: the task of this hypothesis was already there and nothing was written. */
export type VerifyTaskOutcome = { outcome: 'created' | 'exists'; taskId: string }

/** What a cooperative already holds for one hypothesis: its latest proposal and the task that proposal (or an earlier one) made. */
export interface VerifyActionRow {
  proposalId: string
  proposalStatus: string
  proposalExpiresAt: Date
  task: { id: string; status: string; assigneeName: string } | null
}

/**
 * One task per hypothesis. The insert runs after a transaction lock keyed by the cooperative and the hypothesis, so two requests take turns,
 * and the unique index on (htx_code, source_kind, source_id) stays the last line. The task's cooperative is the caller's, in every statement.
 */
export class PostgresVerifyTaskRepository {
  async createForHypothesis(input: VerifyTaskInput): Promise<VerifyTaskOutcome> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${input.userId}`}, true)`
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${input.htxCode}|${VERIFY_TASK_SOURCE_KIND}|${input.hypothesisId}`}))`
      const inserted = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.staff_tasks (htx_code, title_vi, note_vi, due_date, assignee_kind, assignee_ref, assignee_name,
                                          source_kind, source_id, proposal_id, needs_acceptance, data_status)
        VALUES (${input.htxCode}, ${input.titleVi}, ${input.doneWhenVi}, ${input.dueDate}::date, 'user', ${input.assigneeId}, left(${input.assigneeName}, 80),
                ${VERIFY_TASK_SOURCE_KIND}, ${input.hypothesisId}, ${input.proposalId}::uuid, false, ${input.dataStatus})
        -- only the task of this hypothesis may be swallowed; a clash on any other constraint raises
        ON CONFLICT (htx_code, source_kind, source_id) WHERE source_id IS NOT NULL DO NOTHING
        RETURNING id::text AS id
      `
      if (inserted[0]) return { outcome: 'created', taskId: inserted[0].id }
      const existing = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM platform.staff_tasks
        WHERE htx_code = ${input.htxCode} AND source_kind = ${VERIFY_TASK_SOURCE_KIND} AND source_id = ${input.hypothesisId}
      `
      if (!existing[0]) throw new Error('verify-task: the insert wrote nothing and no task of the hypothesis exists')
      return { outcome: 'exists', taskId: existing[0].id }
    })
  }

  /** The task of the hypothesis, else its latest proposal; one query, bound to the cooperative. Null when neither exists. */
  async find(htxCode: string, hypothesisId: string): Promise<VerifyActionRow | null> {
    const rows = await prisma.$queryRaw<{ proposal_id: string; proposal_status: string; expires_at: Date; task_id: string | null; task_status: string | null; assignee_name: string | null }[]>`
      SELECT p.id::text AS proposal_id, p.status AS proposal_status, p.expires_at, t.id::text AS task_id, t.status AS task_status, t.assignee_name
      FROM platform.agent_proposals p
      LEFT JOIN platform.staff_tasks t ON t.proposal_id = p.id AND t.htx_code = p.htx_code AND t.source_kind = ${VERIFY_TASK_SOURCE_KIND}
      WHERE p.htx_code = ${htxCode} AND p.kind = ${VERIFY_TASK_KIND} AND p.subject_ids @> ARRAY[${hypothesisId}]::text[]
      ORDER BY (t.id IS NOT NULL) DESC, p.created_at DESC
      LIMIT 1
    `
    const row = rows[0]
    if (!row) return null
    return {
      proposalId: row.proposal_id,
      proposalStatus: row.proposal_status,
      proposalExpiresAt: row.expires_at,
      task: row.task_id ? { id: row.task_id, status: row.task_status ?? 'open', assigneeName: row.assignee_name ?? '' } : null,
    }
  }
}

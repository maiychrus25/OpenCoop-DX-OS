// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import type {
  CreateTaskOutcome,
  HandoverReasonCode,
  NewStaffTask,
  StaffTask,
  StaffTaskFilter,
  StaffTaskRepository,
  StaffTaskStatus,
  TaskSubject,
  TaskSubjectKind,
} from '@/domain/agent/ports/StaffTaskRepository'
import { ConflictError, ForbiddenError } from '@/domain/errors'
import { prisma } from '@/infrastructure/db/prisma.client'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'
import type { AssigneeKind } from '@/domain/agent/staff-assignee'
import type { PilotStepCode } from '@/domain/agent/pilot-raci'
import type { DataProvenance } from '@/domain/shared/data-provenance'

const LIST_LIMIT = 200
// A bulk call moves at most 200 tasks (the service's limit): 15 s plus 100 ms each, fixed so it stays under every HTTP limit.
const BULK_TIMEOUT_MS = 35_000

type TaskRow = {
  id: string
  title_vi: string
  note_vi: string | null
  due_date: string
  assignee_kind: AssigneeKind
  assignee_ref: string
  assignee_name: string
  status: StaffTaskStatus
  source_kind: string
  source_session_id: string | null
  created_at: Date
  done_at: Date | null
  step_code: PilotStepCode | null
  subject_kind: TaskSubjectKind | null
  subject_id: string | null
  needs_acceptance: boolean
  submitted_at: Date | null
  outcome_vi: string | null
  goal_key: string | null
  data_status: DataProvenance | null
  priority: string | null
  proposal_id: string | null
  ticket_session_id?: string | null
}

/**
 * The columns of a task view. With care tickets on, the conversation of the task's ticket is read too (`ticket_session_id`, for the source
 * link of a task made from a ticket, which has no source session of its own). Off, neither the column nor the table is named, as in the insert.
 */
function columns(): Prisma.Sql {
  const ticket = isCareTicketsEnabled()
    ? `, (SELECT t.session_id::text FROM platform.care_tickets t WHERE t.id = staff_tasks.care_ticket_id AND t.htx_code = staff_tasks.htx_code) AS ticket_session_id`
    : ''
  return Prisma.raw(`
  id::text AS id, title_vi, note_vi, to_char(due_date, 'YYYY-MM-DD') AS due_date, assignee_kind, assignee_ref, assignee_name,
  status, source_kind, source_session_id::text AS source_session_id, created_at, done_at,
  step_code, subject_kind, subject_id, needs_acceptance, submitted_at, outcome_vi, goal_key, data_status, priority, proposal_id::text AS proposal_id${ticket}`)
}

const toTask = (r: TaskRow): StaffTask => ({
  id: r.id, titleVi: r.title_vi, noteVi: r.note_vi, dueDate: r.due_date, assigneeKind: r.assignee_kind, assigneeRef: r.assignee_ref,
  assigneeName: r.assignee_name, status: r.status, sourceKind: r.source_kind, sourceSessionId: r.source_session_id, createdAt: r.created_at,
  doneAt: r.done_at, stepCode: r.step_code, subjectKind: r.subject_kind, subjectId: r.subject_id, needsAcceptance: r.needs_acceptance,
  submittedAt: r.submitted_at, outcomeVi: r.outcome_vi, goalKey: r.goal_key, dataStatus: r.data_status, priority: r.priority,
  proposalId: r.proposal_id, ticketSessionId: r.ticket_session_id ?? null,
})

/** Closes the unfinished tasks of sessions that just closed, in the transaction that closed them (spec 5.7); a null cooperative covers erasure across cooperatives. */
export async function closeTasksForSessions(tx: Prisma.TransactionClient, htxCode: string | null, sessionIds: string[]): Promise<void> {
  if (!sessionIds.length) return
  await tx.$executeRaw`
    UPDATE platform.staff_tasks
    SET status = 'done', closed_reason = 'source_closed', done_at = now(), updated_at = now()
    WHERE (${htxCode}::text IS NULL OR htx_code = ${htxCode}) AND source_session_id = ANY(${sessionIds}::uuid[]) AND status <> 'done'
  `
}

const isGuardError = (e: unknown): boolean => (e as { meta?: { code?: string } })?.meta?.code === 'DX409' || /DX409/.test(String((e as Error)?.message))

export class PostgresStaffTaskRepository implements StaffTaskRepository {
  async createFromApproval(task: NewStaffTask): Promise<CreateTaskOutcome> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', 'system:staff-task', true)`
      if (task.sourceTicketId) {
        // The ticket is the source: it must be open and of this cooperative (a missing table is a closed source, not an error).
        if (!isCareTicketsEnabled()) return 'source_closed'
        const rows = await tx.$queryRaw<{ status: string }[]>`
          SELECT status FROM platform.care_tickets WHERE id = ${task.sourceTicketId}::uuid AND htx_code = ${task.htxCode} FOR SHARE
        `
        if (rows[0]?.status !== 'open') return 'source_closed'
      }
      if (task.sourceSessionId) {
        // FOR SHARE makes a concurrent close wait for this insert, or this check see the close.
        const rows = await tx.$queryRaw<{ status: string }[]>`
          SELECT status FROM platform.chat_sessions
          WHERE id = ${task.sourceSessionId}::uuid AND htx_code = ${task.htxCode} FOR SHARE
        `
        if (rows[0]?.status !== 'handed_off') return 'source_closed'
      }
      // With care tickets on, the task is linked to the live ticket of its session, and a second task for one ticket is a duplicate. Off, the statement
      // does not name the column or the table at all (empty fragments), so turning the switch off is a rollback even if the column is dropped.
      const careTickets = isCareTicketsEnabled()
      const linkColumn = careTickets ? Prisma.sql`, care_ticket_id` : Prisma.empty
      const linkValue = careTickets && task.sourceTicketId
        ? Prisma.sql`, ${task.sourceTicketId}::uuid`
        : careTickets
        ? Prisma.sql`, (SELECT t.id FROM platform.care_tickets t WHERE t.htx_code = ${task.htxCode} AND t.session_id = ${task.sourceSessionId}::uuid AND t.status = 'open')`
        : Prisma.empty
      // A roster task shows the roster's own name; the payload's name is only the fallback.
      const inserted = await tx.$executeRaw`
        INSERT INTO platform.staff_tasks (htx_code, title_vi, note_vi, due_date, assignee_kind, assignee_ref, assignee_name,
                                          source_kind, source_session_id, source_proposal_id, proposal_id,
                                          step_code, subject_kind, subject_id, needs_acceptance, goal_key, data_status${linkColumn})
        VALUES (${task.htxCode}, ${task.titleVi}, ${task.noteVi}, ${task.dueDate}::date, ${task.assigneeKind}, ${task.assigneeRef},
                COALESCE((SELECT left(name, 80) FROM platform.staff_roster
                          WHERE htx_code = ${task.htxCode} AND staff_ref = ${task.assigneeRef} AND ${task.assigneeKind} = 'roster'),
                         left(${task.assigneeName}, 80)),
                ${task.sourceKind}, ${task.sourceSessionId}::uuid, ${task.sourceProposalId}::uuid, ${task.proposalId}::uuid,
                ${task.stepCode ?? null}, ${task.subject?.kind ?? null}, ${task.subject?.id ?? null}, ${task.needsAcceptance ?? false}, ${task.goalKey ?? null}, ${task.dataStatus ?? null}${linkValue})
        ON CONFLICT DO NOTHING
      `
      // No target on the conflict: a repeated proposal and a subject that already has an open task both write nothing.
      if (inserted > 0) return 'created'
      const replay = await tx.$queryRaw<{ ok: boolean }[]>`SELECT EXISTS (SELECT 1 FROM platform.staff_tasks WHERE proposal_id = ${task.proposalId}::uuid) AS ok`
      return replay[0]?.ok ? 'created' : 'duplicate_subject'
    })
  }

  async subjectBelongsToHtx(htxCode: string, subject: TaskSubject): Promise<boolean> {
    const id = subject.id
    const rows =
      subject.kind === 'settlement_period'
        ? await prisma.$queryRaw<{ ok: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM app_tea.settlement_periods s JOIN core.htx_profiles h ON h.id = s.htx_profile_id
                           WHERE s.id = ${id} AND h.htx_code = ${htxCode}) AS ok`
        : subject.kind === 'member_settlement'
          ? await prisma.$queryRaw<{ ok: boolean }[]>`
              SELECT EXISTS (SELECT 1 FROM app_tea.member_settlements m
                             JOIN app_tea.settlement_periods s ON s.id = m.period_id JOIN core.htx_profiles h ON h.id = s.htx_profile_id
                             WHERE m.id = ${id} AND h.htx_code = ${htxCode}) AS ok`
          : await prisma.$queryRaw<{ ok: boolean }[]>`
              SELECT EXISTS (SELECT 1 FROM app_tea.fresh_leaf_tickets t JOIN core.htx_profiles h ON h.id = t.htx_profile_id
                             WHERE t.id = ${id} AND h.htx_code = ${htxCode}) AS ok`
    return rows[0]?.ok === true
  }

  async hasOpenTaskForSubject(htxCode: string, stepCode: PilotStepCode, subject: TaskSubject): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM platform.staff_tasks
        WHERE htx_code = ${htxCode} AND step_code = ${stepCode} AND subject_kind = ${subject.kind} AND subject_id = ${subject.id} AND status <> 'done'
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  async isSourceTicketOpen(htxCode: string, ticketId: string): Promise<boolean> {
    if (!isCareTicketsEnabled()) return false
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM platform.care_tickets WHERE id = ${ticketId}::uuid AND htx_code = ${htxCode} AND status = 'open') AS ok
    `
    return rows[0]?.ok === true
  }

  async isSourceSessionHandedOff(htxCode: string, sessionId: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM platform.chat_sessions WHERE id = ${sessionId}::uuid AND htx_code = ${htxCode} AND status = 'handed_off'
      ) AS ok
    `
    return rows[0]?.ok === true
  }

  async openCountByAssignee(htxCode: string): Promise<Map<string, number>> {
    const rows = await prisma.$queryRaw<{ kind: string; ref: string; n: number }[]>`
      SELECT t.assignee_kind AS kind, t.assignee_ref AS ref, count(*)::int AS n
      FROM platform.staff_tasks t
      LEFT JOIN platform.agent_proposals p ON p.id = t.proposal_id
      WHERE t.htx_code = ${htxCode} AND t.status <> 'done'
        -- a roster task whose proposal expired or was dropped while waiting is dead for the staff app
        AND (t.assignee_kind = 'user' OR t.external_ref IS NOT NULL OR (p.status = 'sent_to_staff_app' AND p.expires_at > now()))
      GROUP BY t.assignee_kind, t.assignee_ref
    `
    return new Map(rows.map((r) => [`${r.kind}:${r.ref}`, r.n]))
  }

  async openCountForUser(htxCode: string, userId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM platform.staff_tasks
      WHERE htx_code = ${htxCode} AND status = 'open' AND assignee_kind = 'user' AND assignee_ref = ${userId}
    `
    return rows[0]?.n ?? 0
  }

  async list(htxCode: string, filter: StaffTaskFilter): Promise<StaffTask[]> {
    const limit = Math.min(filter.limit ?? LIST_LIMIT, LIST_LIMIT)
    // A done-only list shows the latest finished work first, so it is still visible inside the limit.
    const doneOnly = filter.statuses.length > 0 && filter.statuses.every((s) => s === 'done')
    const order = doneOnly ? Prisma.sql`done_at DESC NULLS LAST, id ASC` : Prisma.sql`due_date ASC, created_at ASC, id ASC`
    const rows = await prisma.$queryRaw<TaskRow[]>`
      SELECT ${columns()} FROM platform.staff_tasks
      WHERE htx_code = ${htxCode} AND status = ANY(${[...filter.statuses]}::text[])
        AND (${filter.assigneeUserId ?? null}::text IS NULL OR (assignee_kind = 'user' AND assignee_ref = ${filter.assigneeUserId ?? null}))
        AND (NOT ${filter.awaitingAcceptance === true} OR (needs_acceptance AND submitted_at IS NOT NULL))
      ORDER BY ${order}
      LIMIT ${limit}
    `
    return rows.map(toTask)
  }

  async listUnfinishedUserTasks(htxCode: string, assigneeUserId?: string): Promise<StaffTask[]> {
    const rows = await prisma.$queryRaw<TaskRow[]>`
      SELECT ${columns()} FROM platform.staff_tasks
      WHERE htx_code = ${htxCode} AND status <> 'done' AND assignee_kind = 'user'
        AND (${assigneeUserId ?? null}::text IS NULL OR assignee_ref = ${assigneeUserId ?? null})
      ORDER BY due_date ASC, created_at ASC, id ASC
    `
    return rows.map(toTask)
  }

  async find(htxCode: string, id: string): Promise<StaffTask | null> {
    const rows = await prisma.$queryRaw<TaskRow[]>`SELECT ${columns()} FROM platform.staff_tasks WHERE id = ${id}::uuid AND htx_code = ${htxCode}`
    return rows[0] ? toTask(rows[0]) : null
  }

  async transition(htxCode: string, id: string, to: 'in_progress' | 'done', actor: string, onlyAssignee?: string, outcomeVi?: string): Promise<StaffTask | null> {
    const from = to === 'done' ? ['open', 'in_progress'] : ['open']
    const owner = onlyAssignee ?? null
    return this.write(htxCode, id, actor, to === 'done' ? 'staff.task.done' : 'staff.task.started', async (tx) => {
      const set =
        to === 'done'
          ? Prisma.sql`status = 'done', closed_reason = 'done', done_at = now(), outcome_vi = COALESCE(${outcomeVi ?? null}::text, outcome_vi)`
          : Prisma.sql`status = 'in_progress', started_at = now()`
      return tx.$queryRaw<TaskRow[]>`
        UPDATE platform.staff_tasks SET ${set}, updated_at = now()
        WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status = ANY(${from}::text[])
          AND (${owner}::text IS NULL OR (assignee_kind = 'user' AND assignee_ref = ${owner}))
          -- a task that needs acceptance is closed by accept alone (the service refuses first; this keeps the repository honest)
          AND NOT (${to === 'done'} AND needs_acceptance)
        RETURNING ${columns()}
      `
    }, owner)
  }

  async reassign(htxCode: string, id: string, to: { kind: AssigneeKind; ref: string; name: string }, actor: string, reasonCode?: HandoverReasonCode): Promise<StaffTask | null> {
    return this.write(htxCode, id, actor, 'staff.task.reassigned', (tx) =>
      tx.$queryRaw<TaskRow[]>`
        UPDATE platform.staff_tasks
        -- a task that changes hands is submitted again by its new assignee (the guard refuses an assignee change on a submitted task)
        SET assignee_kind = ${to.kind}, assignee_ref = ${to.ref}, assignee_name = ${to.name.slice(0, 80)}, submitted_at = NULL, updated_at = now()
        WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status <> 'done'
        RETURNING ${columns()}
      `
    , null, reasonCode ? { reason_code: reasonCode } : {})
  }

  async reassignMany(htxCode: string, fromUserId: string, taskIds: readonly string[], to: { kind: AssigneeKind; ref: string; name: string }, actor: string, reasonCode?: HandoverReasonCode): Promise<StaffTask[]> {
    if (!taskIds.length) return []
    try {
      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('dxos.actor', ${actor}, true)`
        const moved: TaskRow[] = []
        for (const id of taskIds) {
          // The same UPDATE as reassign (the submission goes with the change of hands), and still only a task of the person it is taken from.
          const done = await tx.$queryRaw<TaskRow[]>`
            UPDATE platform.staff_tasks
            SET assignee_kind = ${to.kind}, assignee_ref = ${to.ref}, assignee_name = ${to.name.slice(0, 80)}, submitted_at = NULL, updated_at = now()
            WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status <> 'done' AND assignee_kind = 'user' AND assignee_ref = ${fromUserId}
            RETURNING ${columns()}
          `
          if (!done[0]) continue
          await tx.$executeRaw`SELECT audit.record_event('web', 'staff.task.reassigned', ${id}, ${JSON.stringify({ actor, task_id: id, ...(reasonCode ? { reason_code: reasonCode } : {}) })}::jsonb)`
          moved.push(done[0])
        }
        return moved
        // Two round trips per task: Prisma's 5 s default is too short for 200 of them.
      }, { timeout: BULK_TIMEOUT_MS, maxWait: 10_000 })
      return rows.map(toTask)
    } catch (e) {
      // P2028: the transaction was cut (time or connection); it is rolled back as a whole.
      if ((e as { code?: string })?.code === 'P2028') throw new ConflictError('STAFF_TASK_BULK_TIMEOUT', 'Giao lại hàng loạt quá thời gian; chưa việc nào được đổi. Hãy thử lại.')
      if (!isGuardError(e)) throw e
      throw new ConflictError('STAFF_TASK_TRANSITION', 'Không giao lại hàng loạt được; chưa việc nào được đổi.')
    }
  }

  async submit(htxCode: string, id: string, owner: string, outcomeVi: string | null, actor: string): Promise<StaffTask | null> {
    return this.write(htxCode, id, actor, 'staff.task.submitted', (tx) =>
      tx.$queryRaw<TaskRow[]>`
        UPDATE platform.staff_tasks SET submitted_at = now(), outcome_vi = ${outcomeVi}, updated_at = now()
        WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status = 'in_progress' AND needs_acceptance AND submitted_at IS NULL
          AND assignee_kind = 'user' AND assignee_ref = ${owner}
        RETURNING ${columns()}
      `, owner)
  }

  async accept(htxCode: string, id: string, acceptedBy: string): Promise<StaffTask | null> {
    // The own-task check sits in the UPDATE, so a task that changed hands after the service looked cannot be accepted by its new assignee.
    return this.write(htxCode, id, `user:${acceptedBy}`, 'staff.task.accepted', (tx) =>
      tx.$queryRaw<TaskRow[]>`
        UPDATE platform.staff_tasks SET status = 'done', closed_reason = 'done', done_at = now(), updated_at = now()
        WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status = 'in_progress' AND needs_acceptance AND submitted_at IS NOT NULL
          AND NOT (assignee_kind = 'user' AND assignee_ref = ${acceptedBy})
        RETURNING ${columns()}
      `)
  }

  async reject(htxCode: string, id: string, rejectedBy: string, reasonVi: string): Promise<StaffTask | null> {
    return this.write(htxCode, id, `user:${rejectedBy}`, 'staff.task.rejected', (tx) =>
      tx.$queryRaw<TaskRow[]>`
        UPDATE platform.staff_tasks SET submitted_at = NULL, updated_at = now()
        WHERE id = ${id}::uuid AND htx_code = ${htxCode} AND status = 'in_progress' AND needs_acceptance AND submitted_at IS NOT NULL
        RETURNING ${columns()}
      `, null, { reason_vi: reasonVi })
  }

  /** Runs one guarded UPDATE and its audit event; no row means the task is of another cooperative (null) or the move is forbidden (409). */
  private async write(htxCode: string, id: string, actor: string, auditAction: string, update: (tx: Prisma.TransactionClient) => Promise<TaskRow[]>, owner: string | null = null, details: Record<string, unknown> = {}): Promise<StaffTask | null> {
    try {
      const updated = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('dxos.actor', ${actor}, true)`
        const rows = await update(tx)
        // The audit event is written with the change or not at all; details hold ids and flags (and a reject reason), never other text.
        if (rows[0]) await tx.$executeRaw`SELECT audit.record_event('web', ${auditAction}, ${id}, ${JSON.stringify({ actor, task_id: id, ...details })}::jsonb)`
        return rows
      })
      if (updated[0]) return toTask(updated[0])
    } catch (e) {
      if (!isGuardError(e)) throw e
    }
    const found = await prisma.$queryRaw<{ mine: boolean }[]>`
      SELECT (assignee_kind = 'user' AND assignee_ref = ${owner}::text) AS mine FROM platform.staff_tasks WHERE id = ${id}::uuid AND htx_code = ${htxCode}
    `
    if (!found[0]) return null
    if (owner !== null && !found[0].mine) throw new ForbiddenError('Việc này không còn là việc của bạn.')
    throw new ConflictError('STAFF_TASK_TRANSITION', 'Việc này không chuyển được sang trạng thái đó.')
  }
}

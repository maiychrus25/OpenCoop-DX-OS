// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HandoverReasonCode, StaffTask, StaffTaskRepository, StaffTaskStatus } from '@/domain/agent/ports/StaffTaskRepository'
import { assignableRolesFor, PILOT_STEPS, pilotSourceKind, type PilotRole } from '@/domain/agent/pilot-raci'
import { formatAssigneeRef, parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { ConflictError, ForbiddenError, NotFoundError, PolicyCheckUnavailableError, UnprocessableError, ValidationError } from '@/domain/errors'
import { NOTE_TASK_SOURCE_KIND } from '@/domain/notes/note-to-task'
import { VERIFY_TASK_SOURCE_KIND } from '@/domain/anomaly/verify-task'
import { conversationPath } from '@/application/care/conversation-link'
import type { StaffAssigneeDirectory } from './StaffAssigneeDirectory'
import type { Acceptors, AcceptorResolver } from './AcceptorResolver'
import type { DataProvenance } from '@/domain/shared/data-provenance'

export interface TaskViewer {
  userId: string
  role: 'manager' | 'officer' | 'accountant'
  htxCode: string
}

export interface StaffTaskView {
  id: string
  title_vi: string
  note_vi: string | null
  due_date: string
  status: StaffTaskStatus
  assignee_ref: string
  assignee_name: string
  source_kind: string
  source_session_id: string | null
  conversation_href: string | null
  created_at: string
  done_at: string | null
  /** The "5 RÕ" fields; null on a task that is not a pilot step. `standard_vi` is what "done" means for the step. */
  step_code: string | null
  step_title_vi: string | null
  standard_vi: string | null
  subject_kind: string | null
  subject_id: string | null
  subject_href: string | null
  /** Where the task came from and the page for it that the reader's role may open; null when no such page exists for the role. */
  source_ref: { kind: SourceRefKind; href: string } | null
  goal_key: string | null
  outcome_vi: string | null
  needs_acceptance: boolean
  submitted_at: string | null
  /** In progress, needs acceptance and submitted: the tab "Chờ tôi nghiệm thu" of the accountable manager. */
  awaiting_acceptance: boolean
  /** Whether the content is real, synthetic or without enough evidence; null when the task does not say. */
  data_status: DataProvenance | null
  /** must / should / could / wont; null on a task that does not state one. */
  priority: string | null
  /**
   * For a manager reading a task that awaits acceptance: true when nobody can accept it now (the accountable person is the one who
   * submitted it, or nobody is active); such a task stays waiting. Null for every other task and reader.
   */
  no_acceptor: boolean | null
  /**
   * For a manager reading a task that awaits acceptance: true when the accountable person was not resolved from core.step_owners (no row,
   * or neither the owner nor the backup is active) and any active manager stands in. Null when unknown or the task is not waiting.
   */
  acceptance_degraded: boolean | null
}

export type SourceRefKind = 'conversation' | 'settlement' | 'leaf_ticket' | 'proposal'

/** Why a task is on the orphan list: its assignee is no longer an active member, or it waits for acceptance and nobody can accept it. */
export type OrphanReason = 'assignee_inactive' | 'no_acceptor'
export type OrphanTaskView = StaffTaskView & { orphan_reason: OrphanReason }

/** Why a task stayed with its old assignee in a bulk reassignment. */
export type NotMovedReason = 'ROLE_CANNOT_HOLD' | 'ACCEPTOR_IS_TARGET' | 'CHANGED'
/** The most tasks one bulk call moves: one transaction of two round trips each must end well inside every HTTP limit. */
export const BULK_REASSIGN_LIMIT = 200

export interface BulkReassignResult {
  moved: StaffTaskView[]
  /** Tasks of `from_ref` that could move but were not attempted in this call (over the limit); call again to continue. 0 when all were attempted. */
  remaining: number
  not_moved: { task_id: string; title_vi: string; reason: NotMovedReason }[]
}

const ALL_ROLES: readonly PilotRole[] = ['manager', 'officer', 'accountant']

export type TaskListScope = 'mine' | 'all' | 'accept'

const ACCEPTANCE_REQUIRED_MESSAGE = 'Việc này cần được nghiệm thu: hãy gửi nghiệm thu, người có trách nhiệm sẽ đóng việc.'
const NO_USER_MESSAGE = 'Người nhận không có trong danh sách cán bộ có tài khoản web.'

/** The web side of staff tasks: who may see and move which task. The cooperative always comes from the viewer. */
export class StaffTaskService {
  constructor(
    private readonly tasks: Pick<StaffTaskRepository, 'list' | 'listUnfinishedUserTasks' | 'find' | 'transition' | 'reassign' | 'reassignMany' | 'submit' | 'accept' | 'reject'>,
    private readonly directory: Pick<StaffAssigneeDirectory, 'usersStrict' | 'usersStrictWithRoles'>,
    private readonly acceptors: Pick<AcceptorResolver, 'resolve'>
  ) {}

  /**
   * `mine` is the viewer's own web tasks (never roster ones); `all` is the whole cooperative, for managers; `accept` is what waits for the
   * viewer's acceptance (managers): tasks submitted and not yet accepted that the viewer is the accountable person for and did not
   * submit themselves. `statuses` does not apply to `accept` (those tasks are all in progress).
   */
  async list(viewer: TaskViewer, scope: TaskListScope, statuses: StaffTaskStatus[]): Promise<StaffTaskView[]> {
    if (scope === 'all' && viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX xem được việc của cả HTX.')
    if (scope === 'accept' && viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX nghiệm thu được.')
    if (scope === 'mine') return (await this.tasks.list(viewer.htxCode, { assigneeUserId: viewer.userId, statuses })).map((t) => this.view(viewer, t))
    if (scope === 'all') {
      const tasks = await this.tasks.list(viewer.htxCode, { statuses })
      const byStep = await this.acceptorsByStep(viewer.htxCode, tasks, true)
      return tasks.map((t) => this.view(viewer, t, byStep && isAwaiting(t) ? judgement(byStep.get(t.stepCode ?? '')!, t) : undefined))
    }
    const waiting = await this.tasks.list(viewer.htxCode, { statuses: ['in_progress'], awaitingAcceptance: true })
    const byStep = (await this.acceptorsByStep(viewer.htxCode, waiting, false))!
    return waiting
      .filter((t) => !isOwn(viewer, t) && byStep.get(t.stepCode ?? '')!.userIds.includes(viewer.userId))
      .map((t) => this.view(viewer, t, judgement(byStep.get(t.stepCode ?? '')!, t)))
  }

  /**
   * Who may accept, once per step code however many tasks wait on it. With `tolerant` a directory that cannot be read gives null (the
   * flags are then unknown, not false); otherwise the error is the answer (503).
   */
  private async acceptorsByStep(htxCode: string, tasks: StaffTask[], tolerant: boolean): Promise<Map<string, Acceptors> | null> {
    const out = new Map<string, Acceptors>()
    try {
      for (const t of tasks.filter(isAwaiting)) {
        const key = t.stepCode ?? ''
        if (!out.has(key)) out.set(key, await this.acceptors.resolve(htxCode, t.stepCode))
      }
    } catch (error) {
      if (tolerant && error instanceof PolicyCheckUnavailableError) return null
      throw error
    }
    return out
  }

  /**
   * `outcome` is passed only while DXOS_STAFF_TASK_HANDOVER is on: then the task must be done with a non-empty `text` (trimmed, at most 300
   * characters, what the column holds), checked after the lookup, the ownership and the acceptance rule so those answers do not change.
   */
  async act(viewer: TaskViewer, id: string, action: 'start' | 'done', outcome?: { text: string | undefined }): Promise<StaffTaskView> {
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    const own = task.assigneeKind === 'user' && task.assigneeRef === viewer.userId
    // Start is for the assignee alone, managers included: a started roster task would drop out of the staff app's list.
    const ownerOnly = action === 'start' || viewer.role !== 'manager'
    if (ownerOnly && !own) throw new ForbiddenError(action === 'start' ? 'Chỉ người được giao mới bắt đầu được việc này.' : 'Đây không phải việc của bạn.')
    // A task that needs acceptance is closed by `accept` alone, whoever asks (WP05-01 section C).
    if (action === 'done' && task.needsAcceptance && task.status !== 'done') throw new ForbiddenError(ACCEPTANCE_REQUIRED_MESSAGE, 'ACCEPTANCE_REQUIRED')
    let outcomeVi: string | undefined
    if (action === 'done' && outcome) {
      outcomeVi = outcome.text?.trim()
      if (!outcomeVi || outcomeVi.length > 300) throw new ValidationError('Cần ghi kết quả (1 đến 300 ký tự) khi xong việc.')
    }
    const to = action === 'start' ? 'in_progress' : 'done'
    const owner = ownerOnly ? viewer.userId : undefined
    // Without an outcome the call is exactly what it was before WP05-04.
    const moved = outcomeVi === undefined
      ? await this.tasks.transition(viewer.htxCode, id, to, `user:${viewer.userId}`, owner)
      : await this.tasks.transition(viewer.htxCode, id, to, `user:${viewer.userId}`, owner, outcomeVi)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /** The assignee hands a started task that needs acceptance over for the accountable person to check. Nobody else submits, managers included. */
  async submit(viewer: TaskViewer, id: string, outcomeVi: string | undefined): Promise<StaffTaskView> {
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    if (!(task.assigneeKind === 'user' && task.assigneeRef === viewer.userId)) throw new ForbiddenError('Chỉ người được giao mới gửi nghiệm thu được việc này.')
    if (!task.needsAcceptance) throw new ConflictError('STAFF_TASK_TRANSITION', 'Việc này không cần nghiệm thu.')
    // The accountable person decides on the result, so a submission without one is refused.
    if (!outcomeVi?.trim()) throw new UnprocessableError('OUTCOME_REQUIRED', 'Cần ghi kết quả đối chiếu trước khi gửi nghiệm thu.')
    const moved = await this.tasks.submit(viewer.htxCode, id, viewer.userId, outcomeVi.trim(), `user:${viewer.userId}`)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /** The accountable person closes a submitted task (see `assertMayJudge`). */
  async accept(viewer: TaskViewer, id: string): Promise<StaffTaskView> {
    await this.assertMayJudge(viewer, id)
    const moved = await this.tasks.accept(viewer.htxCode, id, viewer.userId)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /** Sends a submitted task back to its assignee (still in progress); the reason is kept in the audit event. */
  async reject(viewer: TaskViewer, id: string, reasonVi: string): Promise<StaffTaskView> {
    await this.assertMayJudge(viewer, id)
    const moved = await this.tasks.reject(viewer.htxCode, id, viewer.userId, reasonVi)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /**
   * Who may accept or reject a submitted task: the person accountable for its step now (core.step_owners, resolved here: owner, else
   * backup, else any manager), and never the person who submitted it, even when A resolves to them: then the task stays waiting and
   * nobody can accept it (a manager sees it with `no_acceptor` in the cooperative list). Both refusals are 403 and change nothing.
   */
  private async assertMayJudge(viewer: TaskViewer, id: string): Promise<void> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX nghiệm thu được.')
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    if (!isAwaiting(task)) throw new ConflictError('STAFF_TASK_TRANSITION', 'Việc này chưa được gửi nghiệm thu.')
    if (isOwn(viewer, task)) throw new ForbiddenError('Bạn không tự nghiệm thu việc của mình được.', 'SELF_ACCEPTANCE_FORBIDDEN')
    if (!(await this.acceptors.resolve(viewer.htxCode, task.stepCode)).userIds.includes(viewer.userId)) {
      throw new ForbiddenError('Bạn không phải người chịu trách nhiệm nghiệm thu bước này.', 'NOT_ACCEPTOR')
    }
  }

  /**
   * Only to a cooperative member with a web account: a roster task is acked by the staff app once, so it cannot be handed back to the roster.
   * A pilot step task goes only to a user holding the role that does the step; reassigning clears the submission (the new assignee submits).
   */
  async reassign(viewer: TaskViewer, id: string, assigneeRef: string, reasonCode?: HandoverReasonCode): Promise<StaffTaskView> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    const target = parseAssigneeRef(assigneeRef)
    const users = await this.candidates(viewer.htxCode, task)
    const chosen = target.kind === 'user' ? users.find((u) => u.ref === formatAssigneeRef('user', target.ref)) : undefined
    if (!chosen) throw new UnprocessableError('INVALID_ASSIGNEE', NO_USER_MESSAGE)
    const to = { kind: 'user' as const, ref: target.ref, name: chosen.name }
    const moved = reasonCode
      ? await this.tasks.reassign(viewer.htxCode, id, to, `user:${viewer.userId}`, reasonCode)
      : await this.tasks.reassign(viewer.htxCode, id, to, `user:${viewer.userId}`)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /**
   * What is stuck (managers only): tasks not done whose assignee is no longer an active member of the cooperative, and tasks waiting for
   * acceptance that nobody can accept (no active manager, or the only one is the person who submitted). The cooperative is the viewer's.
   * An unreadable directory is a 503, never an empty list.
   */
  async orphans(viewer: TaskViewer): Promise<OrphanTaskView[]> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX xem được việc mồ côi.')
    const tasks = await this.tasks.listUnfinishedUserTasks(viewer.htxCode)
    const active = new Set((await this.activeUsers(viewer.htxCode)).map((u) => u.ref))
    const awaiting = tasks.filter((t) => active.has(formatAssigneeRef('user', t.assigneeRef)) && isAwaiting(t))
    const byStep = (await this.acceptorsByStep(viewer.htxCode, awaiting, false))!
    const out: OrphanTaskView[] = []
    for (const t of tasks) {
      if (!active.has(formatAssigneeRef('user', t.assigneeRef))) out.push({ ...this.view(viewer, t), orphan_reason: 'assignee_inactive' })
      else if (isAwaiting(t)) {
        const judged = judgement(byStep.get(t.stepCode ?? '')!, t)
        if (judged.noAcceptor) out.push({ ...this.view(viewer, t, judged), orphan_reason: 'no_acceptor' })
      }
    }
    return out
  }

  /**
   * Hands every not-done task of `fromRef` to `toRef` (managers only; both are `user:<id>`; `toRef` an active member). Each task follows the
   * rules of a single reassign (the role of its step, the submission cleared) and the rule of acceptance: a task whose only possible
   * acceptor is `toRef` is not moved (`ACCEPTOR_IS_TARGET`), as one that `toRef` may not hold (`ROLE_CANNOT_HOLD`); the rest move in one
   * transaction with one audit event each. The answer lists both groups. Nothing is written when the directory cannot be read.
   */
  async reassignBulk(viewer: TaskViewer, fromRef: string, toRef: string, reasonCode?: HandoverReasonCode): Promise<BulkReassignResult> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    const from = parseAssigneeRef(fromRef)
    const target = parseAssigneeRef(toRef)
    if (from.kind !== 'user' || target.kind !== 'user' || from.ref === target.ref) throw new UnprocessableError('INVALID_ASSIGNEE', NO_USER_MESSAGE)
    const tasks = await this.tasks.listUnfinishedUserTasks(viewer.htxCode, from.ref)
    const chosen = (await this.activeUsers(viewer.htxCode)).find((u) => u.ref === formatAssigneeRef('user', target.ref))
    if (!chosen) throw new UnprocessableError('INVALID_ASSIGNEE', NO_USER_MESSAGE)

    const notMoved: BulkReassignResult['not_moved'] = []
    const movable: StaffTask[] = []
    const holders = new Map<string, Set<string>>() // step code ('' = not a step) -> refs that may hold such a task
    const acceptors = new Map<string, Acceptors>()
    for (const t of tasks) {
      const key = t.stepCode ?? ''
      if (!holders.has(key)) holders.set(key, new Set((await this.candidates(viewer.htxCode, t)).map((u) => u.ref)))
      if (!holders.get(key)!.has(formatAssigneeRef('user', target.ref))) { notMoved.push({ task_id: t.id, title_vi: t.titleVi, reason: 'ROLE_CANNOT_HOLD' }); continue }
      if (t.needsAcceptance) {
        if (!acceptors.has(key)) acceptors.set(key, await this.acceptors.resolve(viewer.htxCode, t.stepCode))
        const ids = acceptors.get(key)!.userIds
        if (ids.length > 0 && ids.every((id) => id === target.ref)) { notMoved.push({ task_id: t.id, title_vi: t.titleVi, reason: 'ACCEPTOR_IS_TARGET' }); continue }
      }
      movable.push(t)
    }
    // Oldest first, as the list orders them. Refused tasks stay with the old assignee and are not counted as remaining, so a repeat call
    // takes the next movable ones and ends: moved tasks leave `from_ref`, so repeating is idempotent and never moves a task twice.
    const batch = movable.slice(0, BULK_REASSIGN_LIMIT)
    const remaining = movable.length - batch.length
    const moved = await this.tasks.reassignMany(viewer.htxCode, from.ref, batch.map((t) => t.id), { kind: 'user', ref: target.ref, name: chosen.name }, `user:${viewer.userId}`, reasonCode)
    const movedIds = new Set(moved.map((t) => t.id))
    for (const t of batch) if (!movedIds.has(t.id)) notMoved.push({ task_id: t.id, title_vi: t.titleVi, reason: 'CHANGED' })
    return { moved: moved.map((t) => this.view(viewer, t)), remaining, not_moved: notMoved }
  }

  /** Who a manager can give a task to: the cooperative's active officers and managers with a web account; for a pilot step task (`taskId`), the users holding the role of the step. */
  async assignees(viewer: TaskViewer, taskId?: string): Promise<{ ref: string; name: string; role?: 'officer' | 'manager' | 'accountant' }[]> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    const task = taskId ? await this.tasks.find(viewer.htxCode, taskId) : null
    if (taskId && !task) throw new NotFoundError('Không tìm thấy việc này.')
    return (await this.candidates(viewer.htxCode, task)).map(({ ref, name, role }) => ({ ref, name, role }))
  }

  /** The users a task can be handed to: the role of its step when it has one, the usual officers and managers otherwise. */
  private async candidates(htxCode: string, task: StaffTask | null): Promise<{ ref: string; name: string; role?: 'officer' | 'manager' | 'accountant' }[]> {
    if (!task?.stepCode) return this.users(htxCode)
    try {
      return await this.directory.usersStrictWithRoles(htxCode, assignableRolesFor(pilotSourceKind(task.stepCode)))
    } catch (error) {
      if (error instanceof PolicyCheckUnavailableError) throw new PolicyCheckUnavailableError('Chưa kiểm tra được danh sách cán bộ. Vui lòng thử lại sau.')
      throw error
    }
  }

  /** Every active web user of the cooperative whatever the role (a departed member is not in it). */
  private async activeUsers(htxCode: string) {
    try {
      return await this.directory.usersStrictWithRoles(htxCode, ALL_ROLES)
    } catch (error) {
      if (error instanceof PolicyCheckUnavailableError) throw new PolicyCheckUnavailableError('Chưa kiểm tra được danh sách cán bộ. Vui lòng thử lại sau.')
      throw error
    }
  }

  private async users(htxCode: string) {
    try {
      return await this.directory.usersStrict(htxCode)
    } catch (error) {
      if (error instanceof PolicyCheckUnavailableError) throw new PolicyCheckUnavailableError('Chưa kiểm tra được danh sách cán bộ. Vui lòng thử lại sau.')
      throw error
    }
  }

  private view(viewer: TaskViewer, t: StaffTask, judged?: { noAcceptor: boolean; degraded: boolean }): StaffTaskView {
    return {
      id: t.id,
      title_vi: t.titleVi,
      note_vi: t.noteVi,
      due_date: t.dueDate,
      status: t.status,
      assignee_ref: formatAssigneeRef(t.assigneeKind, t.assigneeRef),
      assignee_name: t.assigneeName,
      source_kind: t.sourceKind,
      source_session_id: t.sourceSessionId,
      // An accountant has no conversation screen.
      conversation_href: t.sourceSessionId && viewer.role !== 'accountant' ? conversationPath(viewer.role, t.sourceSessionId) : null,
      created_at: t.createdAt.toISOString(),
      done_at: t.doneAt?.toISOString() ?? null,
      step_code: t.stepCode,
      step_title_vi: t.stepCode ? PILOT_STEPS[t.stepCode].titleVi : null,
      standard_vi: t.stepCode ? PILOT_STEPS[t.stepCode].standardVi : null,
      subject_kind: t.subjectKind,
      subject_id: t.subjectId,
      subject_href: subjectHref(viewer.role, t),
      source_ref: sourceRef(viewer.role, t),
      goal_key: t.goalKey,
      outcome_vi: t.outcomeVi,
      needs_acceptance: t.needsAcceptance,
      submitted_at: t.submittedAt?.toISOString() ?? null,
      awaiting_acceptance: isAwaiting(t),
      data_status: t.dataStatus,
      priority: t.priority ?? null,
      no_acceptor: isAwaiting(t) && judged ? judged.noAcceptor : null,
      acceptance_degraded: isAwaiting(t) && judged ? judged.degraded : null,
    }
  }
}

/** The screen of the row a task is about; only a settlement period has one that every staff role of this flow can open. */
function subjectHref(role: TaskViewer['role'], t: StaffTask): string | null {
  return t.subjectKind === 'settlement_period' && t.subjectId && role !== 'officer' ? `/${role}/settlements/${encodeURIComponent(t.subjectId)}` : null
}

/**
 * What the task came from and the page for it that this role may open, first match wins: a settlement or a leaf ticket (the business row),
 * the conversation (the task's own session, or the one of its care ticket), then the proposal that made the task. A member settlement has
 * only the list of settlements, a leaf ticket only the list of tickets (no page per row exists). The accountant has no conversation screen,
 * and the proposal page `/<role>/ai?proposal=<id>` loads a proposal of any status by id (executed included) but its API hides
 * `staff.task.create` from the accountant (404), so the accountant gets neither.
 */
function sourceRef(role: TaskViewer['role'], t: StaffTask): StaffTaskView['source_ref'] {
  // A task made from a quick note: there is no link back to the note yet, and the proposal that made it is the owner's own bookkeeping, so there is no link.
  if (t.sourceKind === NOTE_TASK_SOURCE_KIND) return null
  // A verification task of an anomaly hypothesis: its proposal is private to the manager who asked, so a link would be a dead 404.
  if (t.sourceKind === VERIFY_TASK_SOURCE_KIND) return null
  const encoded = t.subjectId ? encodeURIComponent(t.subjectId) : null
  if (role !== 'officer') {
    if (t.subjectKind === 'settlement_period' && encoded) return { kind: 'settlement', href: `/${role}/settlements/${encoded}` }
    if (t.subjectKind === 'member_settlement') return { kind: 'settlement', href: `/${role}/settlements` }
    if (t.subjectKind === 'fresh_leaf_ticket') return { kind: 'leaf_ticket', href: `/${role}/leaf-tickets` }
  }
  if (role === 'accountant') return null
  const sessionId = t.sourceSessionId ?? t.ticketSessionId
  if (sessionId) return { kind: 'conversation', href: conversationPath(role, sessionId) }
  if (t.proposalId) return { kind: 'proposal', href: `/${role}/ai?proposal=${encodeURIComponent(t.proposalId)}` }
  return null
}

const isAwaiting = (t: StaffTask): boolean => t.needsAcceptance && t.status === 'in_progress' && t.submittedAt !== null
const isOwn = (viewer: TaskViewer, t: StaffTask): boolean => t.assigneeKind === 'user' && t.assigneeRef === viewer.userId

/** Whether anyone but the submitter can accept a waiting task, and whether A was found by the any-manager fallback. */
const judgement = (a: Acceptors, t: StaffTask): { noAcceptor: boolean; degraded: boolean } => ({
  noAcceptor: !a.userIds.some((id) => !(t.assigneeKind === 'user' && id === t.assigneeRef)),
  degraded: a.degraded,
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { StaffTask, StaffTaskRepository, StaffTaskStatus } from '@/domain/agent/ports/StaffTaskRepository'
import { assignableRolesFor, PILOT_STEPS, pilotSourceKind } from '@/domain/agent/pilot-raci'
import { formatAssigneeRef, parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { ConflictError, ForbiddenError, NotFoundError, PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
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
  goal_key: string | null
  outcome_vi: string | null
  needs_acceptance: boolean
  submitted_at: string | null
  /** In progress, needs acceptance and submitted: the tab "Chờ tôi nghiệm thu" of the accountable manager. */
  awaiting_acceptance: boolean
  /** Whether the content is real, synthetic or without enough evidence; null when the task does not say. */
  data_status: DataProvenance | null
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

export type TaskListScope = 'mine' | 'all' | 'accept'

const ACCEPTANCE_REQUIRED_MESSAGE = 'Việc này cần được nghiệm thu: hãy gửi nghiệm thu, người có trách nhiệm sẽ đóng việc.'
const NO_USER_MESSAGE = 'Người nhận không có trong danh sách cán bộ có tài khoản web.'

/** The web side of staff tasks: who may see and move which task. The cooperative always comes from the viewer. */
export class StaffTaskService {
  constructor(
    private readonly tasks: Pick<StaffTaskRepository, 'list' | 'find' | 'transition' | 'reassign' | 'submit' | 'accept' | 'reject'>,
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

  async act(viewer: TaskViewer, id: string, action: 'start' | 'done'): Promise<StaffTaskView> {
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    const own = task.assigneeKind === 'user' && task.assigneeRef === viewer.userId
    // Start is for the assignee alone, managers included: a started roster task would drop out of the staff app's list.
    const ownerOnly = action === 'start' || viewer.role !== 'manager'
    if (ownerOnly && !own) throw new ForbiddenError(action === 'start' ? 'Chỉ người được giao mới bắt đầu được việc này.' : 'Đây không phải việc của bạn.')
    // A task that needs acceptance is closed by `accept` alone, whoever asks (WP05-01 section C).
    if (action === 'done' && task.needsAcceptance && task.status !== 'done') throw new ForbiddenError(ACCEPTANCE_REQUIRED_MESSAGE, 'ACCEPTANCE_REQUIRED')
    const moved = await this.tasks.transition(viewer.htxCode, id, action === 'start' ? 'in_progress' : 'done', `user:${viewer.userId}`, ownerOnly ? viewer.userId : undefined)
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
  async reassign(viewer: TaskViewer, id: string, assigneeRef: string): Promise<StaffTaskView> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    const target = parseAssigneeRef(assigneeRef)
    const users = await this.candidates(viewer.htxCode, task)
    const chosen = target.kind === 'user' ? users.find((u) => u.ref === formatAssigneeRef('user', target.ref)) : undefined
    if (!chosen) throw new UnprocessableError('INVALID_ASSIGNEE', NO_USER_MESSAGE)
    const moved = await this.tasks.reassign(viewer.htxCode, id, { kind: 'user', ref: target.ref, name: chosen.name }, `user:${viewer.userId}`)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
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
      goal_key: t.goalKey,
      outcome_vi: t.outcomeVi,
      needs_acceptance: t.needsAcceptance,
      submitted_at: t.submittedAt?.toISOString() ?? null,
      awaiting_acceptance: isAwaiting(t),
      data_status: t.dataStatus,
      no_acceptor: isAwaiting(t) && judged ? judged.noAcceptor : null,
      acceptance_degraded: isAwaiting(t) && judged ? judged.degraded : null,
    }
  }
}

/** The screen of the row a task is about; only a settlement period has one that every staff role of this flow can open. */
function subjectHref(role: TaskViewer['role'], t: StaffTask): string | null {
  return t.subjectKind === 'settlement_period' && t.subjectId && role !== 'officer' ? `/${role}/settlements/${encodeURIComponent(t.subjectId)}` : null
}

const isAwaiting = (t: StaffTask): boolean => t.needsAcceptance && t.status === 'in_progress' && t.submittedAt !== null
const isOwn = (viewer: TaskViewer, t: StaffTask): boolean => t.assigneeKind === 'user' && t.assigneeRef === viewer.userId

/** Whether anyone but the submitter can accept a waiting task, and whether A was found by the any-manager fallback. */
const judgement = (a: Acceptors, t: StaffTask): { noAcceptor: boolean; degraded: boolean } => ({
  noAcceptor: !a.userIds.some((id) => !(t.assigneeKind === 'user' && id === t.assigneeRef)),
  degraded: a.degraded,
})

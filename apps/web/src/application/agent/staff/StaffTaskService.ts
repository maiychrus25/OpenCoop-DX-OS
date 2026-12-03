// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { StaffTask, StaffTaskRepository, StaffTaskStatus } from '@/domain/agent/ports/StaffTaskRepository'
import { PILOT_STEPS } from '@/domain/agent/pilot-raci'
import { formatAssigneeRef, parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { ConflictError, ForbiddenError, NotFoundError, PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
import { conversationPath } from '@/application/care/conversation-link'
import type { StaffAssigneeDirectory } from './StaffAssigneeDirectory'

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
}

export type TaskListScope = 'mine' | 'all' | 'accept'

const ACCEPTANCE_REQUIRED_MESSAGE = 'Việc này cần được nghiệm thu: hãy gửi nghiệm thu, người có trách nhiệm sẽ đóng việc.'
const NO_USER_MESSAGE = 'Người nhận không có trong danh sách cán bộ có tài khoản web.'

/** The web side of staff tasks: who may see and move which task. The cooperative always comes from the viewer. */
export class StaffTaskService {
  constructor(
    private readonly tasks: Pick<StaffTaskRepository, 'list' | 'find' | 'transition' | 'reassign' | 'submit' | 'accept' | 'reject'>,
    private readonly directory: Pick<StaffAssigneeDirectory, 'usersStrict'>
  ) {}

  /**
   * `mine` is the viewer's own web tasks (never roster ones); `all` is the whole cooperative, for managers; `accept` is what waits for the
   * viewer's acceptance (managers): tasks submitted and not yet accepted, not their own unless they are the cooperative's only manager.
   * `statuses` does not apply to `accept` (those tasks are all in progress).
   */
  async list(viewer: TaskViewer, scope: TaskListScope, statuses: StaffTaskStatus[]): Promise<StaffTaskView[]> {
    if (scope === 'all' && viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX xem được việc của cả HTX.')
    if (scope === 'accept' && viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX nghiệm thu được.')
    const filter =
      scope === 'mine'
        ? { assigneeUserId: viewer.userId, statuses }
        : scope === 'all'
          ? { statuses }
          : { statuses: ['in_progress'] as StaffTaskStatus[], awaitingAcceptance: true, excludeAssigneeUserId: (await this.isSoleManager(viewer)) ? undefined : viewer.userId }
    const tasks = await this.tasks.list(viewer.htxCode, filter)
    return tasks.map((t) => this.view(viewer, t))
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
  async submit(viewer: TaskViewer, id: string, outcomeVi: string | null): Promise<StaffTaskView> {
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    if (!(task.assigneeKind === 'user' && task.assigneeRef === viewer.userId)) throw new ForbiddenError('Chỉ người được giao mới gửi nghiệm thu được việc này.')
    if (!task.needsAcceptance) throw new ConflictError('STAFF_TASK_TRANSITION', 'Việc này không cần nghiệm thu.')
    const moved = await this.tasks.submit(viewer.htxCode, id, viewer.userId, outcomeVi, `user:${viewer.userId}`)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /** The accountable person closes a submitted task. Today that is any manager of the cooperative (see `assertMayJudge`). */
  async accept(viewer: TaskViewer, id: string): Promise<StaffTaskView> {
    const allowOwn = await this.assertMayJudge(viewer, id)
    const moved = await this.tasks.accept(viewer.htxCode, id, viewer.userId, allowOwn)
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
   * Who may accept or reject: a manager of the cooperative, and not for their own work unless they are its only manager (then the
   * exception is allowed and the repository writes it into the audit event). Returns whether the task is the viewer's own.
   * Pending core.step_owners: the owner, then the backup, then any manager (the degraded mode of WP05-01 D2) is resolved here.
   */
  private async assertMayJudge(viewer: TaskViewer, id: string): Promise<boolean> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX nghiệm thu được.')
    const task = await this.tasks.find(viewer.htxCode, id)
    if (!task) throw new NotFoundError('Không tìm thấy việc này.')
    if (!task.needsAcceptance || task.status !== 'in_progress' || task.submittedAt === null) {
      throw new ConflictError('STAFF_TASK_TRANSITION', 'Việc này chưa được gửi nghiệm thu.')
    }
    const own = task.assigneeKind === 'user' && task.assigneeRef === viewer.userId
    if (own && !(await this.isSoleManager(viewer))) throw new ForbiddenError('Bạn không tự nghiệm thu việc của mình được.', 'SELF_ACCEPTANCE_FORBIDDEN')
    return own
  }

  /** True when the viewer is the only active manager of the cooperative; a directory that cannot be read is a 503, never a yes. */
  private async isSoleManager(viewer: TaskViewer): Promise<boolean> {
    const managers = (await this.users(viewer.htxCode)).filter((u) => u.role === 'manager')
    return managers.length === 1 && managers[0].ref === formatAssigneeRef('user', viewer.userId)
  }

  /** Only to a cooperative member with a web account: a roster task is acked by the staff app once, so it cannot be handed back to the roster. */
  async reassign(viewer: TaskViewer, id: string, assigneeRef: string): Promise<StaffTaskView> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    if (!(await this.tasks.find(viewer.htxCode, id))) throw new NotFoundError('Không tìm thấy việc này.')
    const target = parseAssigneeRef(assigneeRef)
    const users = await this.users(viewer.htxCode)
    const chosen = target.kind === 'user' ? users.find((u) => u.ref === formatAssigneeRef('user', target.ref)) : undefined
    if (!chosen) throw new UnprocessableError('INVALID_ASSIGNEE', NO_USER_MESSAGE)
    const moved = await this.tasks.reassign(viewer.htxCode, id, { kind: 'user', ref: target.ref, name: chosen.name }, `user:${viewer.userId}`)
    if (!moved) throw new NotFoundError('Không tìm thấy việc này.')
    return this.view(viewer, moved)
  }

  /** Who a manager can give a task to: the cooperative's active officers and managers with a web account. */
  async assignees(viewer: TaskViewer): Promise<{ ref: string; name: string; role?: 'officer' | 'manager' }[]> {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
    return (await this.users(viewer.htxCode)).map(({ ref, name, role }) => ({ ref, name, role }))
  }

  private async users(htxCode: string) {
    try {
      return await this.directory.usersStrict(htxCode)
    } catch (error) {
      if (error instanceof PolicyCheckUnavailableError) throw new PolicyCheckUnavailableError('Chưa kiểm tra được danh sách cán bộ. Vui lòng thử lại sau.')
      throw error
    }
  }

  private view(viewer: TaskViewer, t: StaffTask): StaffTaskView {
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
      awaiting_acceptance: t.needsAcceptance && t.status === 'in_progress' && t.submittedAt !== null,
    }
  }
}

/** The screen of the row a task is about; only a settlement period has one that every staff role of this flow can open. */
function subjectHref(role: TaskViewer['role'], t: StaffTask): string | null {
  return t.subjectKind === 'settlement_period' && t.subjectId && role !== 'officer' ? `/${role}/settlements/${encodeURIComponent(t.subjectId)}` : null
}

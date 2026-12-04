// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { AssigneeKind } from '../staff-assignee'
import type { PilotStepCode } from '../pilot-raci'
import type { DataProvenance } from '../../shared/data-provenance'

export type StaffTaskStatus = 'open' | 'in_progress' | 'done'

/** Why a task changes hands (WP05-04): a fixed list, never free text, because the code lands in the append-only audit log. */
export const HANDOVER_REASON_CODES = ['absence', 'workload', 'wrong_person', 'role_change', 'left_cooperative'] as const
export type HandoverReasonCode = (typeof HANDOVER_REASON_CODES)[number]

/** The business row a pilot step task is about; one open task per `(cooperative, step, subject)`. */
export type TaskSubjectKind = 'settlement_period' | 'member_settlement' | 'fresh_leaf_ticket'
export interface TaskSubject {
  kind: TaskSubjectKind
  /** The bare id of the row. */
  id: string
}

export interface StaffTask {
  id: string
  titleVi: string
  noteVi: string | null
  dueDate: string
  assigneeKind: AssigneeKind
  assigneeRef: string
  assigneeName: string
  status: StaffTaskStatus
  sourceKind: string
  sourceSessionId: string | null
  createdAt: Date
  doneAt: Date | null
  /** The "5 RÕ" fields of a pilot step task; all null on a task that is not one. */
  stepCode: PilotStepCode | null
  subjectKind: TaskSubjectKind | null
  subjectId: string | null
  /** Done only by `accept` of an accountable person, after the assignee submitted it. */
  needsAcceptance: boolean
  /** Set by `submit`, cleared by `reject`; with `needsAcceptance` and `in_progress` it means "waiting for acceptance". */
  submittedAt: Date | null
  outcomeVi: string | null
  goalKey: string | null
  /** Whether the content is real, synthetic or without enough evidence; null = not stated (never assumed real). */
  dataStatus: DataProvenance | null
  /** must / should / could / wont; null on a task that does not state one (every task before WP06-02). Optional so older fixtures compile. */
  priority?: string | null
  /** The `staff.task.create` proposal that made the task (only the source link reads it); absent in older fixtures. */
  proposalId?: string | null
  /** The conversation of the task's care ticket, read only with care tickets on; a ticket task has no `sourceSessionId`. */
  ticketSessionId?: string | null
}

export interface NewStaffTask {
  htxCode: string
  proposalId: string
  titleVi: string
  noteVi: string | null
  dueDate: string
  assigneeKind: AssigneeKind
  /** The column form: a web user id bare, a staff_ref as is. */
  assigneeRef: string
  assigneeName: string
  sourceKind: string
  sourceSessionId: string | null
  /** A care ticket as the source (WP09-02): the task is linked to it; needs the ticket open and of this cooperative. */
  sourceTicketId?: string | null
  sourceProposalId: string | null
  stepCode?: PilotStepCode | null
  subject?: TaskSubject | null
  needsAcceptance?: boolean
  goalKey?: string | null
  dataStatus?: DataProvenance | null
}

/** `duplicate_subject`: another task of the same step and subject is not done yet, so nothing was written. */
export type CreateTaskOutcome = 'created' | 'source_closed' | 'duplicate_subject'

export interface StaffTaskFilter {
  /** Only tasks of this web user; omitted means the whole cooperative. */
  assigneeUserId?: string
  statuses: readonly StaffTaskStatus[]
  /** Only tasks submitted for acceptance and not yet accepted (`needs_acceptance` with `submitted_at` set). */
  awaitingAcceptance?: boolean
  limit?: number
}

/** The web's side of platform.staff_tasks (the staff app's side is StaffSyncRepository). `actor` lands in the row audit; each transition and reassign also records `staff.task.started|done|reassigned`. Always one cooperative. */
export interface StaffTaskRepository {
  /** Inserts the row in the same transaction that checks the source session is still `handed_off`; repeating a proposal is a no-op. */
  createFromApproval(task: NewStaffTask): Promise<CreateTaskOutcome>
  /** Whether the row a subject names belongs to this cooperative (by its code). */
  subjectBelongsToHtx(htxCode: string, subject: TaskSubject): Promise<boolean>
  /** Whether a task of this step and subject is not done yet. */
  hasOpenTaskForSubject(htxCode: string, stepCode: PilotStepCode, subject: TaskSubject): Promise<boolean>
  /** Whether the care ticket is still open and of this cooperative (false with DXOS_CARE_TICKETS off). */
  isSourceTicketOpen(htxCode: string, ticketId: string): Promise<boolean>
  /** Whether the session of a care source is still handed off (an A8 proposal is stale otherwise). */
  isSourceSessionHandedOff(htxCode: string, sessionId: string): Promise<boolean>
  /** Open and in-progress tasks per assignee, keyed `<kind>:<ref>` in the column form. */
  openCountByAssignee(htxCode: string): Promise<Map<string, number>>
  /** The web user's own tasks that are still `open` (the menu badge). */
  openCountForUser(htxCode: string, userId: string): Promise<number>
  list(htxCode: string, filter: StaffTaskFilter): Promise<StaffTask[]>
  /** Every task that is not done and belongs to a web user (all of them, no list cap), or only those of `assigneeUserId`. Oldest due date first. */
  listUnfinishedUserTasks(htxCode: string, assigneeUserId?: string): Promise<StaffTask[]>
  /** One task of this cooperative, or null. */
  find(htxCode: string, id: string): Promise<StaffTask | null>
  /** Moves to `in_progress` or `done` (with `outcomeVi` stored on `done`); null when the task is not of this cooperative, and a ConflictError for a forbidden move. `onlyAssignee` puts the owner check in the UPDATE itself (a ForbiddenError when the row is not that web user's, even if it changed hands after the caller looked). */
  transition(htxCode: string, id: string, to: 'in_progress' | 'done', actor: string, onlyAssignee?: string, outcomeVi?: string): Promise<StaffTask | null>
  /** Gives a task that is not done to another assignee; same null and ConflictError as `transition`. `reasonCode` goes into the audit event. */
  reassign(htxCode: string, id: string, to: { kind: AssigneeKind; ref: string; name: string }, actor: string, reasonCode?: HandoverReasonCode): Promise<StaffTask | null>
  /**
   * Gives the listed tasks of web user `fromUserId` that are still not done to `to`, in one transaction: the submission of each is cleared
   * and each writes the same `staff.task.reassigned` event as `reassign`. A task that is no longer `fromUserId`'s or is done by now is left
   * out of the answer; any other failure (a guard error) undoes the whole call (ConflictError).
   */
  reassignMany(htxCode: string, fromUserId: string, taskIds: readonly string[], to: { kind: AssigneeKind; ref: string; name: string }, actor: string, reasonCode?: HandoverReasonCode): Promise<StaffTask[]>
  /**
   * The assignee (`owner`, in the UPDATE itself) hands an in-progress `needs_acceptance` task over for acceptance: sets `submitted_at` and
   * `outcome_vi`. Null for another cooperative; ForbiddenError when the row is not the owner's; ConflictError for a task that is not
   * in progress, does not need acceptance or is already submitted.
   */
  submit(htxCode: string, id: string, owner: string, outcomeVi: string | null, actor: string): Promise<StaffTask | null>
  /**
   * Closes a submitted task as `done`. The task of the accepting user is never touched (ConflictError): nobody accepts their own work.
   * Null / ConflictError as `transition`.
   */
  accept(htxCode: string, id: string, acceptedBy: string): Promise<StaffTask | null>
  /** Sends a submitted task back to its assignee: clears `submitted_at` (the task stays `in_progress`), the reason lands in the audit event. */
  reject(htxCode: string, id: string, rejectedBy: string, reasonVi: string): Promise<StaffTask | null>
}

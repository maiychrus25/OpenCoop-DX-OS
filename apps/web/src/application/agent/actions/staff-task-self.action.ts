// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { DomainError } from '@/domain/errors'
import { parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { isQuickNoteRole } from '@/domain/notes/quick-note-rules'
import { NOTE_TASK_SOURCE_KIND, noteSourceId, TASK_PRIORITIES } from '@/domain/notes/note-to-task'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { PostgresNoteTaskRepository } from '@/infrastructure/db/notes/PostgresNoteTaskRepository'
import type { ActionDefinition } from '../action-catalog'
import { isRealDay } from '../campaign/vn-day'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const payloadSchema = z
  .object({
    note_id: z.string().uuid(),
    title_vi: z.string().min(1).max(120),
    priority: z.enum(TASK_PRIORITIES),
    due_date: z.string().regex(DAY_RE).refine(isRealDay, 'real date'),
    /** Stored in the task's `note_vi`. */
    done_when_vi: z.string().min(1).max(300),
    /** `user:<id>` of the person the task is for: the sender, nobody else (checked again in `execute`). */
    assignee_ref: z.string().min(1).max(64),
    assignee_name: z.string().min(1).max(80),
    data_status: z.custom<DataProvenance>(isDataProvenance),
  })
  .strict()

export type StaffTaskSelfPayload = z.infer<typeof payloadSchema>

export const SELF_ONLY_MESSAGE = 'Việc này chỉ tạo được cho chính người gửi, do chính người đó duyệt.'
export const NOTE_GONE_MESSAGE = 'Không tìm thấy ghi chú.'
export const NOTE_ARCHIVED_MESSAGE = 'Ghi chú đã lưu trữ, không chuyển thành việc được.'
export const NOTE_CONVERTED_MESSAGE = 'Ghi chú này đã chuyển thành việc.'

/**
 * A person turns one of their own quick notes into a task for themselves (WP06-02). A kind of its own, so `staff.task.create` (medium risk, a
 * manager approves) and the policy stay as they are: this one is low risk, no money, no food safety, so the policy lets the sender approve it.
 * Only a person asks for it (`origins: ['user']`), no agent profile lists it, and `autonomy: 'never'` keeps the automatic runs away. `execute` is the
 * fence: it writes nothing unless the approver is the requester and the assignee.
 */
export const staffTaskSelfAction: ActionDefinition<StaffTaskSelfPayload> = {
  kind: 'staff.task.self',
  titleVi: 'Chuyển ghi chú thành việc của mình',
  risk: 'low',
  approverRoles: ['manager', 'officer', 'accountant'],
  origins: ['user'],
  starters: ['manager', 'officer', 'accountant'],
  autonomy: 'never',
  requesterOnly: true,
  channels: ['web'],
  payloadSchema,
  editableFields: [],
  humanOnlyFields: [],
  subjectTable: null,
  // No repeat window: only a proposal still waiting (proposed or approved) blocks a second one for the same note, so a failed try can be made again.
  repeatAfterHours: null,
  expiresAfterHours: 1,
  preview(payload) {
    return [payload.title_vi, `Hạn: ${payload.due_date.split('-').reverse().join('/')}`, payload.done_when_vi]
  },
  subjects(payload) {
    return [noteSourceId(payload.note_id)]
  },
  // Nothing in the payload can go stale: the note is read under lock when the task is written.
  async isStale() {
    return false
  },
  async execute(payload, approver, ctx) {
    const assignee = parseAssigneeRef(payload.assignee_ref)
    const requester = ctx?.requestedBy
    // requestedBy is null for anything but a user draft, so an agent proposal (or one without a stored requester role) stops here.
    if (
      !requester ||
      requester.sub !== approver.userId ||
      requester.role !== approver.role ||
      assignee.kind !== 'user' ||
      assignee.ref !== approver.userId ||
      !isQuickNoteRole(approver.role)
    ) {
      throw new DomainError(SELF_ONLY_MESSAGE)
    }
    if (!ctx?.proposalId) throw new Error('staff.task.self needs the proposal id')
    const result = await new PostgresNoteTaskRepository().createFromNote({
      htxCode: approver.htxCode,
      userId: approver.userId,
      role: approver.role,
      noteId: payload.note_id,
      proposalId: ctx.proposalId,
      titleVi: payload.title_vi,
      doneWhenVi: payload.done_when_vi,
      priority: payload.priority,
      dueDate: payload.due_date,
      assigneeName: payload.assignee_name,
      dataStatus: payload.data_status,
    })
    if (result.outcome === 'note_missing') throw new DomainError(NOTE_GONE_MESSAGE)
    if (result.outcome === 'note_archived') throw new DomainError(NOTE_ARCHIVED_MESSAGE)
    // A second request that reached the lock after the first finished: the task exists, nothing was written, and this proposal made none.
    if (result.outcome === 'already_converted') throw new DomainError(NOTE_CONVERTED_MESSAGE)
    return { task_id: result.taskId, source_kind: NOTE_TASK_SOURCE_KIND, created: result.outcome === 'created' }
  },
}

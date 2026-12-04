// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { DomainError, ValidationError } from '@/domain/errors'
import { assignableRolesFor, PILOT_STEP_CODES, PILOT_STEPS, pilotSourceKind } from '@/domain/agent/pilot-raci'
import { parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { GOAL_KEY_PATTERN } from '@/domain/agent/strategy'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'
import { PrismaNotificationRepository } from '@/infrastructure/db/notification/prisma-notification-repository'
import { StaffAssigneeDirectory } from '../staff/StaffAssigneeDirectory'
import type { ActionDefinition } from '../action-catalog'
import { isRealDay } from '../campaign/vn-day'
import { isEvidenceStale } from './journal-evidence'

/** The result `state` that moves the proposal to `sent_to_staff_app` instead of `executed`. */
export const WAITING_FOR_STAFF_APP = 'waiting_for_staff_app'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

const staffTaskPayloadObject = z.object({
  title_vi: z.string().min(1).max(120),
  note_vi: z.string().max(500).optional(),
  parcel_id: z.string().min(1).optional(),
  due_date: z.string().regex(DAY_RE).refine(isRealDay, 'real date'),
  assignee_ref: z.string().min(1).max(64),
  assignee_name: z.string().min(1).max(80).optional(),
  source: z
    .object({ kind: z.string().min(1).max(64), proposal_id: z.string().min(1).optional(), session_id: z.string().uuid().optional(), ticket_id: z.string().uuid().optional() })
    .strict()
    .refine((s) => [s.proposal_id, s.session_id, s.ticket_id].filter(Boolean).length <= 1, 'one source id'),
  // The "5 RÕ" fields of a pilot step task (WP05-01 D3): a step, the row it is about, the goal it serves. A payload without them is the task of today.
  step_code: z.enum(PILOT_STEP_CODES).optional(),
  subject: z.object({ kind: z.enum(['settlement_period', 'member_settlement', 'fresh_leaf_ticket']), id: z.string().min(1).max(64) }).strict().optional(),
  goal_key: z.string().regex(GOAL_KEY_PATTERN).optional(),
  // Real, synthetic or not enough evidence; left out when the proposer does not know (never assumed real).
  data_status: z.custom<DataProvenance>(isDataProvenance).optional(),
}).strict()

const staffTaskPayloadSchema = staffTaskPayloadObject
  // A step task comes from its own source kind, is given to a web user, and a subject needs its step (the table's CHECK).
  .refine((p) => (p.step_code ? p.source.kind === pilotSourceKind(p.step_code) : !p.source.kind.startsWith('pilot.')), 'step_code and the pilot source go together')
  .refine((p) => !p.step_code || parseAssigneeRef(p.assignee_ref).kind === 'user', 'a step task goes to a web user')
  .refine((p) => !p.subject || p.step_code !== undefined, 'a subject needs its step')
  // A chat session closing finishes its tasks as source_closed, which would skip the acceptance of a step task.
  .refine((p) => !p.step_code || !p.source.session_id, 'a step task has no chat session source')

export type StaffTaskCreatePayload = z.infer<typeof staffTaskPayloadObject>

function viDate(day: string): string {
  const [y, m, d] = day.split('-')
  return `${d}/${m}/${y}`
}

export const DUPLICATE_SUBJECT_MESSAGE = 'Đã có việc chưa xong cho đối tượng này.'
export const SOURCE_CLOSED_MESSAGE = 'Phiên khách đã đóng, không cần giao việc nữa.'
const GONE_ROSTER_MESSAGE = 'Người nhận việc không còn trong danh sách nhân sự đang làm. Chọn người khác rồi duyệt lại.'
const GONE_USER_MESSAGE = 'Người nhận việc không còn là cán bộ đang hoạt động. Chọn người khác rồi duyệt lại.'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A task row (contract C4). A roster assignee waits for the staff app: it pulls the task and acknowledges it, which is when
 * the proposal becomes `executed`. A web user (`user:<id>`) gets it at once, with a notification.
 */
export const staffTaskCreateAction: ActionDefinition<StaffTaskCreatePayload> = {
  kind: 'staff.task.create',
  titleVi: 'Giao việc cho nhân sự',
  risk: 'medium',
  approverRoles: ['manager'],
  origins: ['agent'],
  autonomy: 'auto',
  channels: ['web', 'telegram'],
  payloadSchema: staffTaskPayloadSchema,
  editableFields: ['assignee_ref', 'due_date', 'note_vi'],
  humanOnlyFields: [],
  subjectTable: null,
  repeatAfterHours: 24,
  expiresAfterHours: 24,
  preview(payload) {
    const lines = [payload.title_vi, `Hạn: ${viDate(payload.due_date)}`]
    lines.push(`Người nhận: ${payload.assignee_name ?? payload.assignee_ref}`)
    if (payload.note_vi) lines.push(payload.note_vi)
    return lines
  },
  subjects(payload) {
    // A step task has no chat or proposal source; its own subject keeps two steps or two rows from sharing one dedupe key.
    if (payload.step_code && payload.subject) return [`${payload.step_code}:${payload.subject.kind}:${payload.subject.id}`]
    if (payload.source.session_id) return [`session:${payload.source.session_id}`]
    if (payload.source.ticket_id) return [`ticket:${payload.source.ticket_id}`]
    return payload.source.proposal_id ? [payload.source.proposal_id] : []
  },
  async validate(payload, ctx) {
    // The row must be of this cooperative; a foreign or missing id is refused the same way, so ids of other cooperatives are not revealed.
    if (payload.subject && !(await new PostgresStaffTaskRepository().subjectBelongsToHtx(ctx.htxCode, payload.subject))) throw new ValidationError('INVALID_SUBJECT')
  },
  async isStale(payload, evidence, ctx) {
    const sessionId = payload.source.session_id
    // Keycloak down must leave the proposal open (check_unavailable), not fail it later as "assignee gone".
    if (parseAssigneeRef(payload.assignee_ref).kind === 'user') {
      await new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()).usersStrictWithRoles(ctx.htxCode, assignableRolesFor(payload.source.kind))
    }
    if (payload.source.ticket_id && !(await new PostgresStaffTaskRepository().isSourceTicketOpen(ctx.htxCode, payload.source.ticket_id))) return SOURCE_CLOSED_MESSAGE
    if (sessionId && !(await new PostgresStaffTaskRepository().isSourceSessionHandedOff(ctx.htxCode, sessionId))) return SOURCE_CLOSED_MESSAGE
    if (payload.step_code && payload.subject && (await new PostgresStaffTaskRepository().hasOpenTaskForSubject(ctx.htxCode, payload.step_code, payload.subject))) return DUPLICATE_SUBJECT_MESSAGE
    return isEvidenceStale(evidence, ctx.htxCode, ctx.loaders)
  },
  async execute(payload, approver, ctx) {
    const assignee = parseAssigneeRef(payload.assignee_ref)
    // The roster or the team may have changed since the agent proposed; only an active assignee can take a task.
    let name = payload.assignee_name ?? payload.assignee_ref
    if (assignee.kind === 'roster') {
      if (!(await new PrismaStaffSyncRepository().isActive(approver.htxCode, assignee.ref))) throw new DomainError(GONE_ROSTER_MESSAGE)
    } else {
      const staff = new PrismaStaffSyncRepository()
      // A web user must hold a role the source can be given to (an accountant only takes a pilot step of theirs).
      const found = (await new StaffAssigneeDirectory(new KeycloakAdminAdapter(), staff).usersStrictWithRoles(approver.htxCode, assignableRolesFor(payload.source.kind))).find((a) => a.ref === payload.assignee_ref)
      if (!found) throw new DomainError(GONE_USER_MESSAGE)
      name = found.name
    }
    if (!ctx?.proposalId) throw new Error('staff.task.create needs the proposal id')
    const outcome = await new PostgresStaffTaskRepository().createFromApproval({
      htxCode: approver.htxCode,
      proposalId: ctx.proposalId,
      titleVi: payload.title_vi,
      noteVi: payload.note_vi ?? null,
      dueDate: payload.due_date,
      assigneeKind: assignee.kind,
      assigneeRef: assignee.ref,
      assigneeName: name,
      sourceKind: payload.source.kind,
      sourceSessionId: payload.source.session_id ?? null,
      sourceTicketId: payload.source.ticket_id ?? null,
      sourceProposalId: payload.source.proposal_id && UUID_RE.test(payload.source.proposal_id) ? payload.source.proposal_id : null,
      stepCode: payload.step_code ?? null,
      subject: payload.subject ?? null,
      needsAcceptance: payload.step_code ? PILOT_STEPS[payload.step_code].needsAcceptance : false,
      goalKey: payload.goal_key ?? null,
      dataStatus: payload.data_status ?? null,
    })
    if (outcome === 'source_closed') throw new DomainError(SOURCE_CLOSED_MESSAGE)
    if (outcome === 'duplicate_subject') throw new DomainError(DUPLICATE_SUBJECT_MESSAGE)
    if (assignee.kind === 'roster') return { state: WAITING_FOR_STAFF_APP }
    await notifyAssignee(assignee.ref, payload.title_vi, approver.htxCode)
    return { assignee: payload.assignee_ref }
  },
}

/** The new-task notice goes through the in-app notification path (which also reaches a linked Telegram); it never fails the approval. */
async function notifyAssignee(userId: string, title: string, htxCode: string): Promise<void> {
  try {
    await new PrismaNotificationRepository().notifyRecipients([userId], { type: 'SYSTEM', title: `Anh/chị có việc mới: ${title}`, body: 'Mở mục Việc của tôi để xem chi tiết.' }, { htxCode })
  } catch (error) {
    console.error('[staff.task.create] new-task notification failed', error)
  }
}

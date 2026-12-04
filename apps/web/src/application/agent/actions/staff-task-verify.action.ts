// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { DomainError, ValidationError } from '@/domain/errors'
import { ANOMALY_SIGNALS, SIGNAL_ROLES, validateWindow } from '@/domain/anomaly/drilldown'
import { parseAssigneeRef } from '@/domain/agent/staff-assignee'
import {
  ASSIGNEE_ROLE_MESSAGE, doneWhenOf, hypothesisIdOf, isDueDayAllowed, REQUESTER_ONLY_MESSAGE, THIN_EVIDENCE_MESSAGE, VERIFY_TASK_KIND, VERIFY_TASK_SOURCE_KIND, verifyTitleOf,
} from '@/domain/anomaly/verify-task'
import { AnomalyDrilldownUseCase } from '@/application/anomaly/AnomalyDrilldownUseCase'
import { PrismaAnomalySource } from '@/infrastructure/db/anomaly/PrismaAnomalySource'
import { PostgresVerifyTaskRepository } from '@/infrastructure/db/anomaly/PostgresVerifyTaskRepository'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { vnDayOf } from '@/domain/shared/local-day'
import { isDemoInstallation } from '@/lib/flags/two-person-money'
import type { ActionDefinition } from '../action-catalog'
import { isRealDay } from '../campaign/vn-day'
import { StaffAssigneeDirectory } from '../staff/StaffAssigneeDirectory'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const day = z.string().regex(DAY_RE).refine(isRealDay, 'real date')

/** No title, note or label: the text of the task is the server's (`verification_action`, `doneWhenOf`), recomputed in `execute`. */
const payloadSchema = z
  .object({
    signal: z.enum(ANOMALY_SIGNALS),
    from: day,
    to: day,
    /** `user:<id>` of an active member holding the owner role of the signal's verification action (checked again in `execute`). */
    assignee_ref: z.string().min(1).max(64),
    due_date: day,
  })
  .strict()

export type StaffTaskVerifyPayload = z.infer<typeof payloadSchema>

const SIGNAL_LABEL: Record<(typeof ANOMALY_SIGNALS)[number], string> = {
  'ticket.void_rate': 'tỷ lệ phiếu cân hủy',
  'batch.out_of_band_rate': 'tỷ lệ mẻ lệch dải',
}

/**
 * A manager opens one verification task for one anomaly hypothesis, for a named person (WP18-02, question 20). A kind of its own, like
 * `staff.task.self`, so `staff.task.create` and the policy stay as they are: low risk, no money, no food safety, so the policy lets the sender
 * confirm. Only a manager asks (`starters`), no agent profile lists it, and `autonomy: 'never'` keeps the automatic runs away. `execute` is the
 * fence: it writes nothing unless the approver is the requester and a manager, and the hypothesis still has enough evidence.
 */
export const staffTaskVerifyAction: ActionDefinition<StaffTaskVerifyPayload> = {
  kind: VERIFY_TASK_KIND,
  titleVi: 'Mở việc kiểm chứng từ phân tích chỉ số',
  risk: 'low',
  approverRoles: ['manager'],
  origins: ['user'],
  starters: ['manager'],
  autonomy: 'never',
  requesterOnly: true,
  channels: ['web'],
  payloadSchema,
  editableFields: [],
  humanOnlyFields: [],
  subjectTable: null,
  // Only a proposal still waiting blocks a second one for the same hypothesis, so a failed try can be made again.
  repeatAfterHours: null,
  expiresAfterHours: 1,
  preview(payload) {
    return [`Việc kiểm chứng: ${SIGNAL_LABEL[payload.signal]}`, `Kỳ: ${payload.from} đến ${payload.to}`, `Hạn: ${payload.due_date.split('-').reverse().join('/')}`]
  },
  subjects(payload) {
    return [hypothesisIdOf(payload.signal, payload)]
  },
  // Nothing in the payload can go stale on its own: `execute` recomputes the hypothesis.
  async isStale() {
    return false
  },
  async execute(payload, approver, ctx) {
    const requester = ctx?.requestedBy
    // requestedBy is null for anything but a user draft, so an agent proposal (or one without a stored requester role) stops here.
    if (!requester || requester.sub !== approver.userId || requester.role !== approver.role || approver.role !== 'manager') {
      throw new DomainError(REQUESTER_ONLY_MESSAGE)
    }
    if (!ctx?.proposalId) throw new Error('staff.task.verify needs the proposal id')
    // Defence in depth: the route checked both already; nothing else may reach here with a window or a day it would have refused.
    const today = vnDayOf(new Date())
    validateWindow(payload.from, payload.to, today)
    if (!isDueDayAllowed(payload.due_date, today)) throw new ValidationError('INVALID_DUE_DATE')
    const assignee = parseAssigneeRef(payload.assignee_ref)
    if (assignee.kind !== 'user') throw new DomainError(ASSIGNEE_ROLE_MESSAGE)
    // The signal's role rule: the manager may open a task only for a signal the manager may read.
    if (!SIGNAL_ROLES[payload.signal].includes('manager')) throw new DomainError(REQUESTER_ONLY_MESSAGE)

    const hypothesis = await new AnomalyDrilldownUseCase(new PrismaAnomalySource()).execute(
      { htxProfileId: approver.htxProfileId, packs: approver.enabledPacks },
      payload.signal,
      { from: payload.from, to: payload.to },
      isDemoInstallation() ? 'synthetic' : 'real'
    )
    // Again at execute: the evidence may have gone thin between the request and the confirmation.
    if (hypothesis.state !== 'ok' || hypothesis.verification_action === null || hypothesis.data_status === 'insufficient_evidence') {
      throw new DomainError(THIN_EVIDENCE_MESSAGE)
    }
    const action = hypothesis.verification_action
    const holders = await new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()).usersStrictWithRoles(approver.htxCode, [action.owner_role])
    const found = holders.find((h) => h.ref === payload.assignee_ref)
    if (!found) throw new DomainError(ASSIGNEE_ROLE_MESSAGE)

    const result = await new PostgresVerifyTaskRepository().createForHypothesis({
      htxCode: approver.htxCode,
      userId: approver.userId,
      hypothesisId: hypothesis.hypothesis_id,
      proposalId: ctx.proposalId,
      titleVi: verifyTitleOf(action.title_vi, { from: payload.from, to: payload.to }),
      doneWhenVi: doneWhenOf(payload.signal),
      dueDate: payload.due_date,
      assigneeId: assignee.ref,
      assigneeName: found.name,
      dataStatus: hypothesis.data_status,
    })
    return { task_id: result.taskId, source_kind: VERIFY_TASK_SOURCE_KIND, created: result.outcome === 'created' }
  },
}

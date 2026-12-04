// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { evidenceDigest } from '@/domain/agent/evidence'
import { ANOMALY_SIGNALS, validateWindow, type AnomalySignal } from '@/domain/anomaly/drilldown'
import { ConflictError, UnprocessableError } from '@/domain/errors'
import { ASSIGNEE_ROLE_MESSAGE, hypothesisIdOf, isProposalWaiting, isDueDayAllowed, THIN_EVIDENCE_MESSAGE, VERIFY_TASK_KIND } from '@/domain/anomaly/verify-task'
import { vnDayOf } from '@/domain/shared/local-day'
import type { VerifyActionRow } from '@/infrastructure/db/anomaly/PostgresVerifyTaskRepository'
import type { Tenant } from '@/lib/api/tenant'
import type { CreateProposalUseCase } from '../agent/CreateProposalUseCase'
import type { DecideProposalUseCase } from '../agent/DecideProposalUseCase'
import { isRealDay } from '../agent/campaign/vn-day'
import type { DrilldownResult } from './AnomalyDrilldownUseCase'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const USER_REF_RE = /^user:[A-Za-z0-9._-]{1,58}$/

/** The signal, the window, the person and the day: nothing else. The title and the "done when" text are the server's, the cooperative is the session's. */
export const verifyTaskBodySchema = z
  .object({
    signal: z.enum(ANOMALY_SIGNALS),
    from: z.string().regex(DAY_RE).refine(isRealDay, 'real date'),
    to: z.string().regex(DAY_RE).refine(isRealDay, 'real date'),
    assignee_ref: z.string().regex(USER_REF_RE),
    due_date: z
      .string()
      .regex(DAY_RE)
      .refine(isRealDay, 'real date')
      .refine((d) => isDueDayAllowed(d, vnDayOf(new Date())), 'from today to 60 days ahead'),
  })
  .strict()

export type VerifyTaskInput = z.infer<typeof verifyTaskBodySchema>

export interface VerifyTaskResult {
  /** True when this request made the task (201); false when one already existed (200). */
  created: boolean
  hypothesisId: string
  proposal: { id: string; status: string }
  task: { id: string; status: string } | null
}

export interface VerifyTaskDeps {
  /** The read's own computation: the hypothesis of the cooperative for the signal and the window. */
  hypothesis(tenant: Tenant, signal: AnomalySignal, window: { from: string; to: string }): Promise<DrilldownResult>
  /** Whether the person is an active member of the cooperative holding this role. */
  holdsRole(htxCode: string, assigneeRef: string, role: 'accountant' | 'officer'): Promise<boolean>
  actions: { find(htxCode: string, hypothesisId: string): Promise<VerifyActionRow | null> }
  create: Pick<CreateProposalUseCase, 'execute'>
  decide: Pick<DecideProposalUseCase, 'execute'>
  /** Waits between the reads of a request that lost a race; tests inject one that waits for nothing. */
  sleep?: (ms: number) => Promise<void>
}

const WAIT_STEPS = 10
const WAIT_MS = 300

/**
 * A manager opens one verification task for one anomaly hypothesis (WP18-02), through the proposal machinery: a user-origin proposal of kind
 * `staff.task.verify`, confirmed by the same manager, so policy, audit and events run as for any proposal. One task per hypothesis: the proposal
 * dedupe, the lock in the writing transaction and the unique index on the task are three lines; the loser of a race gets the same task.
 */
export class VerifyTaskUseCase {
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: VerifyTaskDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  async execute(tenant: Tenant, input: VerifyTaskInput): Promise<VerifyTaskResult> {
    const window = validateWindow(input.from, input.to, vnDayOf(new Date()))
    const hypothesisId = hypothesisIdOf(input.signal, window)
    const hypothesis = await this.deps.hypothesis(tenant, input.signal, window)
    // Never from thin evidence: not a tea cooperative, too few rows, or nothing to verify.
    if (hypothesis.state !== 'ok' || hypothesis.verification_action === null) throw new UnprocessableError('ANOMALY_THIN_EVIDENCE', THIN_EVIDENCE_MESSAGE)
    const existing = await this.deps.actions.find(tenant.htxCode, hypothesisId)
    // An overdue `proposed` row waits for nothing: the request goes on to `create`, which expires it the existing way.
    if (existing?.task) return this.answer(hypothesisId, existing, false)
    // A proposal still waiting without a task is the winner of a race between its create and its decide: wait for its task like the loser at `create`.
    // A row a crash left behind never gets one: it is answered as it stands (waiting), not as an error.
    if (existing && isProposalWaiting(existing, new Date())) return this.waitForWinner(tenant.htxCode, hypothesisId, existing)
    if (!(await this.deps.holdsRole(tenant.htxCode, input.assignee_ref, hypothesis.verification_action.owner_role))) {
      throw new UnprocessableError('ANOMALY_ASSIGNEE_ROLE', ASSIGNEE_ROLE_MESSAGE)
    }

    const userName = (tenant.userName ?? tenant.userId).slice(0, 80)
    const created = await this.deps.create.execute({
      htxCode: tenant.htxCode,
      agent: 'assistant',
      kind: VERIFY_TASK_KIND,
      payload: { signal: input.signal, from: window.from, to: window.to, assignee_ref: input.assignee_ref, due_date: input.due_date },
      reasonVi: 'Trưởng HTX mở việc kiểm chứng cho một giả thuyết từ phân tích chỉ số.',
      evidence: { rows: [], sha256: evidenceDigest([]) },
      origin: 'user',
      requestedBy: tenant.userId,
      requestedByName: userName,
      requesterRole: tenant.role as 'manager',
      channel: 'web',
    })
    // Another request for this hypothesis is in flight: wait for its result, then answer with the same task.
    if (!created) return this.waitForWinner(tenant.htxCode, hypothesisId)

    let outcome
    try {
      outcome = await this.deps.decide.execute({ proposalId: created.id, tenant, userName, decision: 'approve', channel: 'web' })
    } catch (error) {
      await this.cancel(tenant, userName, created.id)
      throw error
    }
    const made = await this.deps.actions.find(tenant.htxCode, hypothesisId)
    if (made?.task) return this.answer(hypothesisId, made, outcome.outcome === 'executed' && outcome.result.created === true)
    if (outcome.outcome !== 'failed') await this.cancel(tenant, userName, created.id)
    throw new UnprocessableError('ANOMALY_VERIFY_REFUSED', outcome.outcome === 'failed' ? outcome.error : 'Chưa mở được việc kiểm chứng. Vui lòng thử lại.')
  }

  private answer(hypothesisId: string, row: VerifyActionRow, created: boolean): VerifyTaskResult {
    return { created, hypothesisId, proposal: { id: row.proposalId, status: row.proposalStatus }, task: row.task ? { id: row.task.id, status: row.task.status } : null }
  }

  /** With `leftover` (the waiting row already read), no task after the wait answers that row; without it the wait ends in a 409. */
  private async waitForWinner(htxCode: string, hypothesisId: string, leftover?: VerifyActionRow): Promise<VerifyTaskResult> {
    let last = leftover
    for (let step = 0; step < WAIT_STEPS; step++) {
      await this.sleep(WAIT_MS)
      const row = await this.deps.actions.find(htxCode, hypothesisId)
      if (row?.task) return this.answer(hypothesisId, row, false)
      if (row) last = row
    }
    if (last) return this.answer(hypothesisId, last, false)
    throw new ConflictError('ANOMALY_VERIFY_IN_PROGRESS', 'Đang mở việc kiểm chứng. Vui lòng thử lại sau ít giây.')
  }

  /** A proposal that stayed open would block the next try for its hour, so the sender withdraws it. */
  private async cancel(tenant: Tenant, userName: string, proposalId: string): Promise<void> {
    try {
      await this.deps.decide.execute({ proposalId, tenant, userName, decision: 'reject', note: 'Không hoàn tất, người gửi huỷ.', channel: 'web' })
    } catch (error) {
      console.error('[VerifyTask] could not withdraw proposal', proposalId, error)
    }
  }
}

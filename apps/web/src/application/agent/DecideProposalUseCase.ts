// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { CampaignRepository } from '@/domain/agent/ports/CampaignRepository'
import type { ExecutionAuditMeta, ProposalRepository } from '@/domain/agent/ports/ProposalRepository'
import type { ImprovementRepository, ImprovementSettlement } from '@/domain/agent/ports/ImprovementRepository'
import type { DecisionChannel, Proposal, ProposalStatus } from '@/domain/agent/proposal'
import { DomainError, ForbiddenError, NotFoundError, PolicyCheckUnavailableError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'
import { logger } from '@/lib/logger'
import { isMoneyStepUpEnabled } from '@/lib/api/recent-auth'
import { canSeeKind, ensureAppActions, isHiddenFrom, getAction, type ActionDefinition, type ApproverRole, type ExecuteContext } from './action-catalog'
import type { EvidenceLoaders } from './actions/journal-evidence'
import { appActorCheck } from './app-actions/default-app-actions'
import type { ProposalReplyNotifier, ReplyOutcome } from './intake/ProposalReplyNotifier'
import { evaluateProposalPolicy, policyDigest, POLICY_VERSION, type PolicyDeps, type PolicyReason, type PolicyRule } from './policy'
import { emergencySelfApproval, type EmergencySelfApproval } from './policy/emergency-self-approval'
import { demoSelfApproval, type DemoSelfApproval } from './policy/demo-self-approval'

/** Starts the decision note of a request its own requester approved under the emergency rule. */
export const EMERGENCY_NOTE_PREFIX = 'Tự duyệt khẩn cấp: '
/** Starts the decision note of a request its own requester approved under the demo exception. */
export const DEMO_NOTE_PREFIX = 'Tự duyệt (bản demo): '
const STEP_UP_TELEGRAM_VI = 'Duyệt tiền cần đăng nhập lại gần đây. Vui lòng duyệt trên web.'
const RECORD_DELAYS_MS = [0, 250, 1000]
const GENERIC_EXECUTION_FAILURE = 'Không thể thực hiện đề xuất. Vui lòng thử lại sau.'

export interface DecideProposalInput {
  proposalId: string
  tenant: Tenant
  userName: string
  decision: 'approve' | 'reject'
  note?: string
  editedPayload?: Record<string, unknown>
  channel: DecisionChannel
  now?: Date
}

export type DecideProposalOutcome =
  | { outcome: 'executed'; result: Record<string, unknown> }
  | { outcome: 'failed'; error: string }
  | { outcome: 'rejected' }
  | { outcome: 'stale'; reasonVi?: string }
  | { outcome: 'expired' }
  | { outcome: 'already_decided'; by: string | null; at: Date | null; status: ProposalStatus }
  | { outcome: 'policy_blocked'; reasons: PolicyReason[] }
  | { outcome: 'self_approval' }
  | { outcome: 'check_unavailable' }

export class DecideProposalUseCase {
  constructor(
    private readonly repo: Pick<
      ProposalRepository,
      'findById' | 'claim' | 'markRejected' | 'markStale' | 'markExpired' | 'markExecuted' | 'markFailed' | 'markBookkeepingPending'
    >,
    private readonly loaders?: EvidenceLoaders,
    private readonly runExecute?: (
      definition: ActionDefinition<any>,
      payload: Record<string, unknown>,
      tenant: Tenant,
      /** Present only for a user draft: who asked for it (actor v2). */
      ctx?: ExecuteContext
    ) => Promise<Record<string, unknown>>,
    /** When an item of a draft campaign is decided, that campaign becomes partial (M7). */
    private readonly campaigns?: Pick<CampaignRepository, 'itemOfDraftCampaign' | 'setStatus'>,
    /** An improvement follows its proposal: adopted when executed, declined when rejected (M8). */
    private readonly improvements?: Pick<ImprovementRepository, 'settleProposal'>,
    /** The plugin check of the policy layer (3 s, fails closed). */
    private readonly check: PolicyDeps['check'] = appActorCheck,
    /** Tells the sender of a user draft how it ended; never called for an auto-run. */
    private readonly replies?: Pick<ProposalReplyNotifier, 'notify'>,
    /** The step-up of the channel (the web route's `requireRecentAuth`); an approval of a human money request calls it before the claim. */
    private readonly stepUp?: () => Promise<void>,
    /** Waits between the tries that record an execution; tests inject one that waits for nothing. */
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  ) {}

  async execute(input: DecideProposalInput): Promise<DecideProposalOutcome> {
    const seen: { proposal?: Proposal; titleVi?: string } = {}
    const outcome = await this.decide(input, seen)
    await this.reply(input, outcome, seen)
    // A refused decision (the policy said no, nothing was decided) moves neither the campaign nor an improvement.
    if (!['already_decided', 'policy_blocked', 'self_approval', 'check_unavailable'].includes(outcome.outcome)) {
      await this.markCampaignPartial(input.tenant.htxCode, input.proposalId)
      await this.settleImprovement(input, outcome)
    }
    return outcome
  }

  /** Never changes the outcome: a failure here is logged, the decision already stands. */
  private async reply(input: DecideProposalInput, outcome: DecideProposalOutcome, seen: { proposal?: Proposal; titleVi?: string }): Promise<void> {
    const { proposal } = seen
    if (!this.replies || !proposal || proposal.origin !== 'user' || input.channel === 'autopilot') return
    const detail: Partial<Record<DecideProposalOutcome['outcome'], [ReplyOutcome, string]>> = {
      executed: ['executed', seen.titleVi ?? proposal.kind],
      rejected: ['rejected', input.note?.trim() ?? ''],
      failed: ['failed', outcome.outcome === 'failed' ? outcome.error : ''],
      stale: ['stale', outcome.outcome === 'stale' ? (outcome.reasonVi ?? 'dữ liệu đã thay đổi') : ''],
      expired: ['expired', ''],
    }
    const entry = detail[outcome.outcome]
    if (!entry) return
    try {
      await this.replies.notify(proposal, entry[0], entry[1])
    } catch (err) {
      console.error('[DecideProposal] could not tell the sender of proposal', proposal.id, err)
    }
  }

  /** Never changes the outcome: a failure here is logged, the decision already stands. */
  private async settleImprovement(input: DecideProposalInput, outcome: DecideProposalOutcome): Promise<void> {
    if (!this.improvements) return
    let settlement: ImprovementSettlement
    if (outcome.outcome === 'executed') {
      settlement = { status: 'adopted', decidedBy: input.tenant.userId, adoptedAt: input.now ?? new Date() }
    } else if (outcome.outcome === 'rejected') {
      settlement = { status: 'declined', decidedBy: input.tenant.userId }
    } else {
      return
    }
    try {
      await this.improvements.settleProposal(input.tenant.htxCode, input.proposalId, settlement)
    } catch (err) {
      console.error('[DecideProposal] could not move the improvement of proposal', input.proposalId, err)
    }
  }

  /** Never changes the outcome: a failure here is logged, the decision already stands. */
  private async markCampaignPartial(htxCode: string, proposalId: string): Promise<void> {
    if (!this.campaigns) return
    try {
      const draft = await this.campaigns.itemOfDraftCampaign(htxCode, proposalId)
      if (draft) {
        await this.campaigns.setStatus(htxCode, draft.id, {
          to: 'partial',
          from: ['draft'],
          event: { op: 'agent.campaign.item_decided', details: { proposal_id: proposalId } },
        })
      }
    } catch (err) {
      console.error('[DecideProposal] could not move the draft campaign to partial', proposalId, err)
    }
  }

  private async decide(input: DecideProposalInput, seen: { proposal?: Proposal; titleVi?: string }): Promise<DecideProposalOutcome> {
    const proposal = await this.repo.findById(input.tenant.htxCode, input.proposalId)
    if (!proposal) {
      throw new NotFoundError('Không tìm thấy đề xuất')
    }
    // A private proposal (staff.task.self) of another person is an unknown id, before any read of the kind, claim or status change.
    if (isHiddenFrom(proposal.kind, proposal.requestedBy, input.tenant.userId)) {
      throw new NotFoundError('Không tìm thấy đề xuất')
    }
    seen.proposal = proposal

    await ensureAppActions(proposal.kind)
    const definition = getAction(proposal.kind, input.tenant.htxCode)
    if (!definition) {
      // The app was removed or disabled for this cooperative: its open proposal is over, and the app is not called.
      if (proposal.kind.startsWith('app.')) return this.expireOfGoneApp(input, proposal)
      throw new ValidationError('UNKNOWN_KIND')
    }

    seen.titleVi = definition.titleVi
    // An accountant never learns that a proposal of another kind exists (404, like the detail routes).
    if (!canSeeKind(definition, input.tenant.role)) throw new NotFoundError('Không tìm thấy đề xuất')
    if (!definition.approverRoles.includes(input.tenant.role as ApproverRole)) {
      throw new ForbiddenError('Bạn không có quyền duyệt loại đề xuất này')
    }

    if (proposal.status !== 'proposed') {
      return {
        outcome: 'already_decided',
        by: proposal.decidedByName,
        at: proposal.decidedAt,
        status: proposal.status,
      }
    }

    // Defence in depth: the tick judges eligibility first, but this path never auto-runs what a person must decide.
    if (input.channel === 'autopilot' && (definition.risk !== 'low' || definition.money || definition.foodSafety || definition.autonomy !== 'auto' ||
        proposal.policy?.verdicts.some((v) => v.outcome === 'require_human'))) {
      return { outcome: 'policy_blocked', reasons: [{ rule: 'rbac', reason_vi: 'Việc này cần người duyệt, không tự chạy.' }] }
    }

    // The rules changed since this proposal was judged (or it was made before versions existed): a person decides it, with a fresh evaluation below.
    if (input.channel === 'autopilot' && proposal.policy?.policy_version !== POLICY_VERSION) {
      return { outcome: 'policy_blocked', reasons: [{ rule: 'rbac', reason_vi: 'Bộ luật đã đổi, cần người duyệt.' }] }
    }

    // An auto-run acts as the agent, on behalf of the manager who enabled the mode.
    const autopilot =
      input.channel === 'autopilot' ? { actor: `autopilot:${proposal.agent}`, enabledBy: input.tenant.userId } : undefined

    const now = input.now ?? new Date()
    if (proposal.expiresAt.getTime() <= now.getTime()) {
      const changed = await this.repo.markExpired(input.tenant.htxCode, proposal.id, { actorId: input.tenant.userId, autopilot })
      return changed ? { outcome: 'expired' } : this.readConflict(input.tenant.htxCode, proposal.id)
    }

    if (input.decision === 'reject') {
      const note = input.note?.trim() ?? ''
      if (!note || note.length > 500) {
        throw new ValidationError('Vui lòng nhập lý do từ chối (từ 1 đến 500 ký tự)')
      }
      const rejected = await this.repo.markRejected(input.tenant.htxCode, proposal.id, {
        userId: input.tenant.userId,
        userName: input.userName,
        role: input.tenant.role,
        channel: input.channel,
        note,
        editedPayload: null,
      })
      if (!rejected) {
        return this.readConflict(input.tenant.htxCode, proposal.id)
      }
      return { outcome: 'rejected' }
    }

    // The approval is the act that writes the money, so the step-up stands here (not on a rejection, not on other kinds).
    if (definition.money === true && definition.humanRequest === true && isMoneyStepUpEnabled()) {
      if (input.channel === 'telegram') return { outcome: 'policy_blocked', reasons: [{ rule: 'money', reason_vi: STEP_UP_TELEGRAM_VI }] }
      // Fail closed: a caller that cannot show a recent sign-in does not approve money.
      if (!this.stepUp) return { outcome: 'policy_blocked', reasons: [{ rule: 'money', reason_vi: STEP_UP_TELEGRAM_VI }] }
      await this.stepUp()
    }

    let effectiveRaw: Record<string, unknown> = { ...proposal.payload }
    let editedForDb: Record<string, unknown> | null = null
    if (input.editedPayload && Object.keys(input.editedPayload).length > 0) {
      for (const key of Object.keys(input.editedPayload)) {
        if (!definition.editableFields.includes(key)) {
          throw new ValidationError(`Trường '${key}' không được phép chỉnh sửa`)
        }
      }
      effectiveRaw = { ...effectiveRaw, ...input.editedPayload }
      editedForDb = input.editedPayload
    }

    const parsedPayload = definition.payloadSchema.safeParse(effectiveRaw)
    if (!parsedPayload.success) {
      throw new ValidationError('INVALID_PAYLOAD')
    }

    let stale: boolean | string
    try {
      stale = await definition.isStale(parsedPayload.data, proposal.evidence, {
        htxCode: input.tenant.htxCode,
        loaders: this.loaders,
      })
    } catch (err) {
      if (err instanceof PolicyCheckUnavailableError) return { outcome: 'check_unavailable' }
      throw err
    }
    if (stale) {
      const reasonVi = typeof stale === 'string' ? stale : undefined
      const changed = await this.repo.markStale(input.tenant.htxCode, proposal.id, { actorId: input.tenant.userId, autopilot, ...(reasonVi && { reasonVi }) })
      // Nothing changed means someone decided it first, which is the more useful answer.
      return changed ? { outcome: 'stale', ...(reasonVi && { reasonVi }) } : this.readConflict(input.tenant.htxCode, proposal.id)
    }

    // Re-judged now, after the stale check and before the claim; a proposal from before 1.34.0 simply has no stored verdicts.
    const policy = await evaluateProposalPolicy(
      {
        stage: 'decide',
        definition,
        payload: parsedPayload.data as Record<string, unknown>,
        origin: proposal.origin,
        risk: proposal.risk,
        requesterRole: proposal.requestedByRole ?? null,
        requestedBy: proposal.requestedBy,
        deciderId: input.tenant.userId,
        actor: input.tenant,
      },
      { check: this.check }
    )
    const blocks = policy.verdicts.filter((v) => v.outcome === 'block')
    // The only ways past a self-approval block, both for a money request (PO item 7): the emergency rule or the demo exception, judged here and audited in the claim.
    let emergency: EmergencySelfApproval | null = null
    let demo: DemoSelfApproval | null = null
    if (blocks.length > 0) {
      if (!blocks.every((v) => v.rule === 'self_approval')) {
        return { outcome: 'policy_blocked', reasons: blocks.map(({ rule, reason_vi }) => ({ rule, reason_vi })) }
      }
      emergency = await emergencySelfApproval({
        definition,
        payload: parsedPayload.data as Record<string, unknown>,
        approver: input.tenant,
        requestedBy: proposal.requestedBy,
        note: input.note,
      })
      // Only when the emergency rule said no: the demo exception is its own rule and never changes the emergency one.
      if (!emergency) {
        demo = await demoSelfApproval({
          definition,
          payload: parsedPayload.data as Record<string, unknown>,
          approver: input.tenant,
          requestedBy: proposal.requestedBy,
          note: input.note,
        })
      }
      if (!emergency && !demo) return { outcome: 'self_approval' }
    }
    if (policy.staleReasonVi) {
      const reasonVi = policy.staleReasonVi
      const changed = await this.repo.markStale(input.tenant.htxCode, proposal.id, { actorId: input.tenant.userId, autopilot, reasonVi })
      return changed ? { outcome: 'stale', reasonVi } : this.readConflict(input.tenant.htxCode, proposal.id)
    }
    if (policy.checkUnavailable) return { outcome: 'check_unavailable' }
    const policyAudit = {
      rules: Array.from(new Set(policy.verdicts.map((v) => v.rule))) as PolicyRule[],
      digest: policyDigest(policy.verdicts),
      version: POLICY_VERSION,
      created_version: proposal.policy?.policy_version ?? null,
      // Money keeps the full verdicts and reasons in the approval audit (G1).
      ...(definition.money && { verdicts: policy.verdicts }),
    }

    const claimed = await this.repo.claim(input.tenant.htxCode, proposal.id, {
      userId: input.tenant.userId,
      userName: input.userName,
      role: input.tenant.role,
      channel: input.channel,
      // The reason marks the row: a request decided by its own requester is an emergency or a demo self-approval.
      note: emergency ? `${EMERGENCY_NOTE_PREFIX}${emergency.reason}` : demo ? `${DEMO_NOTE_PREFIX}${demo.reason}` : input.note?.trim() || null,
      editedPayload: editedForDb,
      autopilot,
      policy: policyAudit,
      ...(emergency && {
        emergency: {
          requesterId: input.tenant.userId,
          subjectIds: definition.subjects(parsedPayload.data),
          amountVnd: emergency.amountVnd.toString(),
          limitVnd: emergency.limitVnd.toString(),
          reason: emergency.reason,
        },
      }),
      ...(demo && {
        demo: {
          requesterId: input.tenant.userId,
          subjectIds: definition.subjects(parsedPayload.data),
          amountVnd: demo.amountVnd.toString(),
          reason: demo.reason,
        },
      }),
    })
    if (!claimed) {
      return this.readConflict(input.tenant.htxCode, proposal.id)
    }

    const audit = {
      actorId: input.tenant.userId,
      agent: proposal.agent,
      kind: proposal.kind,
      subjectIds: definition.subjects(parsedPayload.data),
      autopilot,
      policy: policyAudit,
      // The money is written below, after this decision: its executed or failed event marks the ids it lists as demo.
      ...(demo && { demo: true }),
    }
    let result: Record<string, unknown>
    try {
      const executor = this.runExecute ?? ((def, payload, approver, ctx) => def.execute(payload, approver, ctx))
      // A user draft tells the app who asked for it; an agent proposal has no requester to name.
      const requestedBy = this.requesterOf(proposal)
      result = await executor(definition, parsedPayload.data, input.tenant, { requestedBy, proposalId: proposal.id, ...(proposal.correlationId && { correlationId: proposal.correlationId }) })
    } catch (err) {
      // Domain errors are meant for the user; anything else is logged and shown as a generic message.
      const message = err instanceof DomainError ? err.message : GENERIC_EXECUTION_FAILURE
      if (!(err instanceof DomainError)) {
        console.error('[DecideProposal] execution failed for proposal', proposal.id, err)
      }
      await this.repo.markFailed(input.tenant.htxCode, proposal.id, message, audit, err instanceof DomainError ? 'execution_domain_error' : 'bookkeeping_or_infra_error')
      return { outcome: 'failed', error: message }
    }

    // The action has run. Only the record of it is retried, never the action; the answer stays `executed` whatever happens to the record.
    await this.recordExecution(input.tenant.htxCode, proposal, result, audit)
    return { outcome: 'executed', result }
  }

  /** Three tries (after 0, 250 and 1000 ms) to write "executed"; then the row is marked `bookkeeping_pending` so it is never swept up as failed. */
  private async recordExecution(htxCode: string, proposal: Proposal, result: Record<string, unknown>, audit: ExecutionAuditMeta): Promise<void> {
    for (const delay of RECORD_DELAYS_MS) {
      if (delay > 0) await this.sleep(delay)
      try {
        if (!(await this.repo.markExecuted(htxCode, proposal.id, result, audit))) {
          // The update matched no approved row of this cooperative: an earlier try may have recorded it (its reply lost), or something else changed the row. Ids only.
          logger.error('agent.proposal.execution_record_matched_no_row', { htxCode, proposalId: proposal.id })
        }
        return
      } catch (err) {
        console.error('[DecideProposal] could not record execution of proposal', proposal.id, err)
      }
    }
    try {
      await this.repo.markBookkeepingPending(htxCode, proposal.id, result)
    } catch (err) {
      console.error('[DecideProposal] could not mark proposal bookkeeping_pending', proposal.id, err)
    }
    // Ids only: never the payload or the result.
    logger.error('agent.proposal.bookkeeping_lost', { proposalId: proposal.id, correlationId: proposal.correlationId })
  }

  private requesterOf(proposal: Proposal): ExecuteContext['requestedBy'] {
    if (proposal.origin !== 'user' || !proposal.requestedBy || !proposal.requestedByName || !proposal.requestedByRole) return null
    return { sub: proposal.requestedBy, name: proposal.requestedByName, role: proposal.requestedByRole, at: proposal.createdAt.toISOString() }
  }

  private async expireOfGoneApp(input: DecideProposalInput, proposal: Proposal): Promise<DecideProposalOutcome> {
    // The catalogue load may have expired it just now: that is still the answer, not "someone decided it".
    if (proposal.status === 'expired') return { outcome: 'expired' }
    if (proposal.status !== 'proposed') {
      return { outcome: 'already_decided', by: proposal.decidedByName, at: proposal.decidedAt, status: proposal.status }
    }
    if (await this.repo.markExpired(input.tenant.htxCode, proposal.id, { actorId: input.tenant.userId })) return { outcome: 'expired' }
    const latest = await this.readConflict(input.tenant.htxCode, proposal.id)
    return latest.outcome === 'already_decided' && latest.status === 'expired' ? { outcome: 'expired' } : latest
  }

  private async readConflict(htxCode: string, proposalId: string): Promise<DecideProposalOutcome> {
    const latest = await this.repo.findById(htxCode, proposalId)
    return {
      outcome: 'already_decided',
      by: latest?.decidedByName ?? null,
      at: latest?.decidedAt ?? null,
      status: latest?.status ?? 'approved',
    }
  }
}

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canonicalJson } from '@/domain/agent/evidence'
import type { ProposalRepository } from '@/domain/agent/ports/ProposalRepository'
import type { Evidence, Proposal } from '@/domain/agent/proposal'
import { ConflictError, NotFoundError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'
import { getAction, type StarterRole } from './action-catalog'
import { CreateProposalUseCase } from './CreateProposalUseCase'
import { evidenceForSubjects } from './evidence-for-subjects'
import { EVIDENCE_LOADERS, type EvidenceLoaders } from './actions/journal-evidence'
import { isMoneyRequestWritten } from '@/infrastructure/db/agent/PrismaMoneyRequestReader'

export type MoneyRequestKind = 'ticket.void' | 'settlement.payout' | 'ledger.adjust'

/**
 * The request a money route stores instead of writing money while the two-person rule is on: a user-origin proposal made
 * after `CreateUserDraftUseCase`. One open request per kind and subject: a second click returns the open one.
 */
export class CreateMoneyRequestUseCase {
  private readonly create: CreateProposalUseCase

  constructor(
    private readonly repo: Pick<ProposalRepository, 'create' | 'createdSince' | 'list'>,
    private readonly loaders: EvidenceLoaders = EVIDENCE_LOADERS,
    private readonly written: (proposal: Proposal) => Promise<boolean> = isMoneyRequestWritten
  ) {
    this.create = new CreateProposalUseCase(repo, loaders)
  }

  async execute(input: { tenant: Tenant; userName: string; kind: MoneyRequestKind; payload: Record<string, unknown> }): Promise<{ proposalId: string; created: boolean }> {
    const { tenant, kind, payload } = input
    const definition = getAction(kind)
    if (!definition) throw new ValidationError('UNKNOWN_KIND')
    const evidence = await evidenceForSubjects(kind, payload, tenant.htxCode, this.loaders).catch((err: unknown) => {
      // A row of another cooperative reads as missing, as the money use cases answer it.
      if (err instanceof ValidationError && err.message === 'EVIDENCE_NOT_IN_HTX') throw new NotFoundError('Không tìm thấy đối tượng cần xử lý')
      throw err
    })
    refuseWhatCannotRun(kind, payload, evidence)
    if (kind === 'ledger.adjust') await this.refuseRepeatOfInterrupted(tenant.htxCode, payload)
    const created = await this.create.execute({
      htxCode: tenant.htxCode,
      agent: 'assistant',
      kind,
      payload,
      reasonVi: `Do ${input.userName} gửi qua web`,
      evidence,
      origin: 'user',
      requestedBy: tenant.userId,
      requestedByName: input.userName.slice(0, 200),
      requesterRole: tenant.role as StarterRole,
      sourceRef: null,
      replyChannel: null,
      channel: 'web',
    })
    if (created) return { proposalId: created.id, created: true }

    // Deduped: the open request of this subject is the answer.
    const parsed = definition.payloadSchema.parse(payload)
    const dedupeKey = `${kind}:${canonicalJson(Array.from(new Set(definition.subjects(parsed))))}`
    const open = await this.repo.list(tenant.htxCode, { statuses: ['proposed', 'approved'], kind, limit: 200 })
    const existing = open.find((p) => p.dedupeKey === dedupeKey)
    if (!existing) throw new ConflictError('REQUEST_NOT_STORED', 'Chưa lưu được đề nghị. Vui lòng thử lại.')
    // Only the same person asking the same thing is a repeated click; anything else must not look accepted.
    if (existing.requestedBy !== tenant.userId || canonicalJson(existing.payload) !== canonicalJson(parsed)) {
      throw new ConflictError('REQUEST_ALREADY_OPEN', OPEN_VI[kind])
    }
    return { proposalId: existing.id, created: false }
  }

  /** An earlier identical adjustment whose execution was interrupted after the entry was written must not be written again. */
  private async refuseRepeatOfInterrupted(htxCode: string, payload: Record<string, unknown>): Promise<void> {
    const failed = await this.repo.list(htxCode, { statuses: ['failed'], kind: 'ledger.adjust', limit: 200 })
    const same = (p: Proposal) => ['household_id', 'amount_vnd', 'reason'].every((k) => p.payload[k] === payload[k])
    for (const p of failed) {
      if (p.result?.error === 'interrupted' && same(p) && (await this.written(p))) {
        throw new ConflictError('REQUEST_ALREADY_DONE', 'Đề nghị trước đó đã được thực hiện. Vui lòng kiểm tra sổ cái; nếu đây là một khoản mới, hãy ghi lý do khác.')
      }
    }
  }
}

const OPEN_VI: Record<MoneyRequestKind, string> = {
  'ticket.void': 'Đã có một đề nghị huỷ phiếu cân này đang chờ xử lý.',
  'settlement.payout': 'Đã có một đề nghị chi trả dòng quyết toán này đang chờ xử lý.',
  'ledger.adjust': 'Đã có một đề nghị điều chỉnh sổ cho hộ này đang chờ xử lý.',
}

/**
 * What the switch-off path refuses at once, read from the evidence rows already loaded: same codes and messages. A ticket
 * that is settled or in a batch is not in the ticket evidence (no extra read here), so that case still fails at execution.
 */
function refuseWhatCannotRun(kind: MoneyRequestKind, payload: Record<string, unknown>, evidence: Evidence): void {
  const values = evidence.rows[0]?.values ?? {}
  if (kind === 'ticket.void' && values.status === 'VOIDED') throw new ConflictError('TICKET_VOIDED', 'Phiếu này đã được huỷ.')
  if (kind !== 'settlement.payout') return
  if (values.period_id !== payload.period_id) throw new NotFoundError('Không tìm thấy dòng quyết toán')
  if (BigInt(String(values.payable_vnd)) <= BigInt(0)) throw new ConflictError('NOTHING_TO_PAY', 'Không có khoản chi trả.')
  if (values.paid_at) throw new ConflictError('ALREADY_PAID', 'Khoản này đã được ghi trả.')
}

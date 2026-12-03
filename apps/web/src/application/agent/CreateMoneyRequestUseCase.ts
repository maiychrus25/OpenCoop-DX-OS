// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canonicalJson } from '@/domain/agent/evidence'
import type { ProposalRepository } from '@/domain/agent/ports/ProposalRepository'
import { ConflictError, NotFoundError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'
import { getAction, type StarterRole } from './action-catalog'
import { CreateProposalUseCase } from './CreateProposalUseCase'
import { evidenceForSubjects } from './evidence-for-subjects'
import { EVIDENCE_LOADERS, type EvidenceLoaders } from './actions/journal-evidence'

export type MoneyRequestKind = 'ticket.void' | 'settlement.payout' | 'ledger.adjust'

/**
 * The request a money route stores instead of writing money while the two-person rule is on: a user-origin proposal made
 * after `CreateUserDraftUseCase`. One open request per kind and subject: a second click returns the open one.
 */
export class CreateMoneyRequestUseCase {
  private readonly create: CreateProposalUseCase

  constructor(
    private readonly repo: Pick<ProposalRepository, 'create' | 'createdSince' | 'list'>,
    private readonly loaders: EvidenceLoaders = EVIDENCE_LOADERS
  ) {
    this.create = new CreateProposalUseCase(repo, loaders)
  }

  async execute(input: { tenant: Tenant; userName: string; kind: MoneyRequestKind; payload: Record<string, unknown> }): Promise<{ proposalId: string }> {
    const { tenant, kind, payload } = input
    const definition = getAction(kind)
    if (!definition) throw new ValidationError('UNKNOWN_KIND')
    const evidence = await evidenceForSubjects(kind, payload, tenant.htxCode, this.loaders).catch((err: unknown) => {
      // A row of another cooperative reads as missing, as the money use cases answer it.
      if (err instanceof ValidationError && err.message === 'EVIDENCE_NOT_IN_HTX') throw new NotFoundError('Không tìm thấy đối tượng cần xử lý')
      throw err
    })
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
    if (created) return { proposalId: created.id }

    // Deduped: the open request of this subject is the answer.
    const parsed = definition.payloadSchema.parse(payload)
    const dedupeKey = `${kind}:${canonicalJson(Array.from(new Set(definition.subjects(parsed))))}`
    const open = await this.repo.list(tenant.htxCode, { statuses: ['proposed', 'approved'], kind, limit: 200 })
    const existing = open.find((p) => p.dedupeKey === dedupeKey)
    if (!existing) throw new ConflictError('REQUEST_NOT_STORED', 'Chưa lưu được đề nghị. Vui lòng thử lại.')
    return { proposalId: existing.id }
  }
}

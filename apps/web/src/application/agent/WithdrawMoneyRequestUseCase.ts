// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { ProposalRepository } from '@/domain/agent/ports/ProposalRepository'
import { ConflictError, NotFoundError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'
import { isMoneyRequest } from './money-request-status'

export const WITHDRAW_NOTE = 'Người gửi rút lại'

/**
 * The sender takes back an open money request. It is a rejection with a fixed note (no new status), allowed only to the
 * sender and only while the request is `proposed`; nobody can approve through this path.
 */
export class WithdrawMoneyRequestUseCase {
  constructor(private readonly repo: Pick<ProposalRepository, 'findById' | 'markRejected'>) {}

  async execute(input: { tenant: Tenant; userName: string; proposalId: string; now?: Date }): Promise<void> {
    const { tenant } = input
    const proposal = await this.repo.findById(tenant.htxCode, input.proposalId)
    // Someone else's request, or any other kind of proposal, is a plain 404.
    if (!proposal || proposal.requestedBy !== tenant.userId || !isMoneyRequest(proposal.kind)) throw new NotFoundError('Không tìm thấy đề xuất')
    if (proposal.status !== 'proposed') throw new ConflictError('NOT_WITHDRAWABLE', 'Đề nghị này đã được xử lý nên không rút lại được.')
    if (proposal.expiresAt.getTime() <= (input.now ?? new Date()).getTime()) throw new ConflictError('PROPOSAL_EXPIRED', 'Đề nghị đã hết hạn.')
    const rejected = await this.repo.markRejected(tenant.htxCode, proposal.id, {
      userId: tenant.userId,
      userName: input.userName,
      role: tenant.role,
      channel: 'web',
      note: WITHDRAW_NOTE,
      editedPayload: null,
    })
    if (!rejected) throw new ConflictError('NOT_WITHDRAWABLE', 'Đề nghị này đã được xử lý nên không rút lại được.')
  }
}

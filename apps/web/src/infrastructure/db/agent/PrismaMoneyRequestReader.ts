// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Proposal } from '@/domain/agent/proposal'
import { prisma } from '@/infrastructure/db/prisma.client'

/**
 * Whether the money row of an approved request is already written (the use case ran, `markExecuted` did not): a ticket
 * that is voided, a line with `paid_at`, an adjustment entry of the requester made after the decision.
 */
export async function isMoneyRequestWritten(proposal: Pick<Proposal, 'kind' | 'htxCode' | 'payload' | 'requestedBy' | 'decidedAt'>): Promise<boolean> {
  const payload = proposal.payload as Record<string, string | undefined>
  if (proposal.kind === 'ticket.void' && payload.ticket_id) {
    return (await prisma.freshLeafTicket.count({ where: { id: payload.ticket_id, htx_profile: { htx_code: proposal.htxCode }, status: 'VOIDED' } })) > 0
  }
  if (proposal.kind === 'settlement.payout' && payload.line_id) {
    return (await prisma.memberSettlement.count({ where: { id: payload.line_id, paid_at: { not: null }, period: { htx_profile: { htx_code: proposal.htxCode } } } })) > 0
  }
  if (proposal.kind === 'ledger.adjust' && payload.household_id && proposal.requestedBy && proposal.decidedAt) {
    return (
      (await prisma.memberLedgerEntry.count({
        where: {
          household_id: payload.household_id,
          htx_profile: { htx_code: proposal.htxCode },
          entry_type: 'ADJUSTMENT',
          amount_vnd: BigInt(String(proposal.payload.amount_vnd)),
          note: String(proposal.payload.reason),
          created_by_id: proposal.requestedBy,
          created_at: { gte: proposal.decidedAt },
        },
      })) > 0
    )
  }
  return false
}

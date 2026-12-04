// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Proposal, ProposalStatus } from '@/domain/agent/proposal'
import { getAction } from './action-catalog'

export const isMoneyRequest = (kind: string): boolean => getAction(kind)?.humanRequest === true

/**
 * The status a person is shown for a money request, derived rather than read raw (WP05-01 D1, M-b): expiry is lazy, so a
 * `proposed` row past its time is expired; and an `approved` row, or a `failed` one marked `interrupted`, whose money is already written (`markExecuted` failed) is done.
 */
export async function derivedRequestStatus(
  proposal: Proposal,
  now: Date,
  written: (proposal: Proposal) => Promise<boolean>
): Promise<ProposalStatus> {
  if (proposal.status === 'proposed' && proposal.expiresAt.getTime() <= now.getTime()) return 'expired'
  // `failInterrupted` turns a row whose execution never reached markExecuted into `failed`/`interrupted`: the money may be written.
  const interrupted = proposal.status === 'failed' && proposal.result?.error === 'interrupted'
  if ((proposal.status === 'approved' || interrupted) && (await written(proposal))) return 'executed'
  return proposal.status
}

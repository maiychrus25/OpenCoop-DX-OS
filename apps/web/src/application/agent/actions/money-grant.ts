// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { SecondPersonGrant } from '@/lib/flags/two-person-money'
import type { ExecuteContext } from '../action-catalog'

/** The grant of an executing request: the person who asked is the one recorded. Without a requester there is no grant. */
export function secondPersonGrant(ctx?: ExecuteContext): SecondPersonGrant | undefined {
  return ctx?.requestedBy?.sub && ctx.proposalId ? { recordedBy: ctx.requestedBy.sub, proposalId: ctx.proposalId } : undefined
}

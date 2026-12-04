// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Tenant } from '@/lib/api/tenant'
import { isDemoSelfApprovalEnabled } from '@/lib/flags/two-person-money'
import type { ActionDefinition } from '../action-catalog'
import { EMERGENCY_REASON_MIN_CHARS, INVISIBLE } from './emergency-self-approval'

export interface DemoSelfApproval {
  amountVnd: bigint
  /** The trimmed reason the manager gave with the approval. */
  reason: string
}

/**
 * The demo exception (PO item 7): on a demo installation (DXOS_DEMO_REALM=1) with the two-person rule and DXOS_DEMO_SELF_APPROVAL on,
 * a manager approves their own human money request with a written reason (same minimum as the emergency rule). There is no amount
 * limit, but the amount must be readable so the audit says it. Anything else is a refusal (null). Judged only after the emergency
 * rule said no; it never changes the emergency rule, and an accountant never self-approves.
 */
export async function demoSelfApproval(input: {
  definition: ActionDefinition<any>
  payload: Record<string, unknown>
  approver: Tenant
  requestedBy: string | null
  note: string | undefined
}): Promise<DemoSelfApproval | null> {
  if (!isDemoSelfApprovalEnabled()) return null
  const { definition, approver } = input
  if (definition.humanRequest !== true || definition.money !== true || !definition.moneyAmountVnd) return null
  if (approver.role !== 'manager' || input.requestedBy === null || input.requestedBy !== approver.userId) return null
  const reason = input.note?.trim() ?? ''
  if (reason.replace(INVISIBLE, '').length < EMERGENCY_REASON_MIN_CHARS) return null
  const amountVnd = await definition.moneyAmountVnd(input.payload, approver)
  return amountVnd === null ? null : { amountVnd, reason }
}

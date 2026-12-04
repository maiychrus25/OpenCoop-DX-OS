// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Tenant } from '@/lib/api/tenant'
import { emergencySelfApprovalMaxVnd, isEmergencySelfApprovalEnabled } from '@/lib/flags/two-person-money'
import type { ActionDefinition } from '../action-catalog'

export const EMERGENCY_REASON_MIN_CHARS = 10
// Blanks and Unicode format characters (zero-width space and joiners, bidi marks): they never count toward the reason.
export const INVISIBLE = new RegExp('[\\s\\p{Cf}]', 'gu')

export interface EmergencySelfApproval {
  amountVnd: bigint
  limitVnd: bigint
  /** The trimmed reason the manager gave with the approval. */
  reason: string
}

/**
 * The only way a person approves their own money request (PO item 7): the emergency switch and a positive limit are set,
 * the approver is a manager who is also the requester, the kind is a human money request, a reason of at least ten
 * visible characters (no blanks, no zero-width or other format characters) comes with the approval, and the amount of the action is within the limit. Anything else, or any
 * amount that cannot be read, is a refusal (null). Cheap and read-free while the emergency switch is off.
 */
export async function emergencySelfApproval(input: {
  definition: ActionDefinition<any>
  payload: Record<string, unknown>
  approver: Tenant
  requestedBy: string | null
  note: string | undefined
}): Promise<EmergencySelfApproval | null> {
  if (!isEmergencySelfApprovalEnabled()) return null
  const limitVnd = emergencySelfApprovalMaxVnd()
  const { definition, approver } = input
  if (limitVnd === null || definition.humanRequest !== true || definition.money !== true || !definition.moneyAmountVnd) return null
  if (approver.role !== 'manager' || input.requestedBy === null || input.requestedBy !== approver.userId) return null
  const reason = input.note?.trim() ?? ''
  if (reason.replace(INVISIBLE, '').length < EMERGENCY_REASON_MIN_CHARS) return null
  const amountVnd = await definition.moneyAmountVnd(input.payload, approver)
  if (amountVnd === null || amountVnd > limitVnd) return null
  return { amountVnd, limitVnd, reason }
}

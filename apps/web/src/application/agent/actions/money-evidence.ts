// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { utcTimestamp } from '@/domain/agent/evidence'

// Evidence of the human money requests. Amounts are decimal strings (they are BigInt); never a bank account.

export interface EvidenceMemberSettlement {
  id: string
  period_id: string
  household_id: string
  payable_vnd: bigint
  paid_at: Date | string | null
  period: { status: string }
}

export function memberSettlementValues(line: EvidenceMemberSettlement): Record<string, unknown> {
  return {
    id: line.id,
    period_id: line.period_id,
    household_id: line.household_id,
    payable_vnd: line.payable_vnd.toString(),
    paid_at: utcTimestamp(line.paid_at),
    period_status: line.period.status,
  }
}

export function householdLedgerValues(household: { id: string; balance_vnd: bigint }): Record<string, unknown> {
  return { id: household.id, ledger_balance_vnd: household.balance_vnd.toString() }
}

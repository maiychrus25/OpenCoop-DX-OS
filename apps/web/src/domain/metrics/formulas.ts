// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { settleHousehold, type SettleInput } from '@/domain/ledger/settlement'

const ZERO = BigInt(0)

export interface OpenPayableParts {
  /** Closed settlement lines not paid yet. */
  closed_unpaid: bigint
  /** Money of the open (unsettled) tickets. */
  open_leaf: bigint
  /** Open input advances, as a negative number. */
  open_advances: bigint
  /** Sum of `outstanding` of the households with an open slip; negative is an old debt. */
  carried_balance: bigint
  /** Sum of the negative nets that `settleHousehold` lifts to zero per household. */
  floor_adjustment: bigint
}

/**
 * `payable.open_total_vnd@1`: what the cooperative would pay if it closed a period now. The closed unpaid lines plus
 * `settleHousehold` of every household with an open ticket or advance, so the figure is the one the closing writes.
 * The five parts always add up to `totalVnd`.
 */
export function openPayable(closedUnpaidVnd: bigint, households: readonly SettleInput[]): { totalVnd: bigint; parts: OpenPayableParts } {
  let total = closedUnpaidVnd
  const parts: OpenPayableParts = { closed_unpaid: closedUnpaidVnd, open_leaf: ZERO, open_advances: ZERO, carried_balance: ZERO, floor_adjustment: ZERO }
  for (const h of households) {
    const settled = settleHousehold(h)
    total += settled.payableVnd
    parts.open_leaf += h.leafVnd
    parts.open_advances -= h.advancesVnd
    parts.carried_balance += h.outstandingVnd
    parts.floor_adjustment += settled.debtOutVnd
  }
  return { totalVnd: total, parts }
}

export type Ratio = { state: 'ok'; value: string } | { state: 'missing' }

/** A rate of two counts: `value` is the ratio to four decimals, half up; no denominator is `missing`, never 0. */
export function ratioOf(numerator: number, denominator: number): Ratio {
  if (denominator <= 0) return { state: 'missing' }
  const n = BigInt(numerator)
  const d = BigInt(denominator)
  const scaled = (n * BigInt(20000) + d) / (BigInt(2) * d)
  const whole = scaled / BigInt(10000)
  return { state: 'ok', value: `${whole}.${(scaled % BigInt(10000)).toString().padStart(4, '0')}` }
}

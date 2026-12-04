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

const MS_HOUR = BigInt(3_600_000)
const TEN = BigInt(10)
/** Tenths to text with the sign once, in front (`-15` is `-1.5`, never `-1.-5`). */
const tenthsText = (tenths: bigint) => {
  const abs = tenths < BigInt(0) ? -tenths : tenths
  return `${tenths < BigInt(0) ? '-' : ''}${abs / TEN}.${abs % TEN}`
}

/** Percentile `num/den` of sorted milliseconds, linear between neighbours (`percentile_cont`), in hours to one decimal, half up. */
function percentileHours(sortedMs: readonly bigint[], num: number, den: number): string {
  const d = BigInt(den)
  const k = BigInt(sortedMs.length - 1) * BigInt(num)
  const index = Number(k / d)
  const lo = sortedMs[index]
  const hi = sortedMs[index + 1] ?? lo
  const scaled = lo * d + (hi - lo) * (k % d)
  const unit = d * MS_HOUR
  // Half up as a floor of x + 1/2, so a negative value rounds the same way a positive one does.
  const numerator = scaled * TEN * BigInt(2) + unit
  const divisor = BigInt(2) * unit
  const quotient = numerator / divisor
  return tenthsText(numerator % divisor < BigInt(0) ? quotient - BigInt(1) : quotient)
}

/**
 * `settlement.close_to_paid_hours@1`: median and p90 of `paid_at - closed_at` over the lines with money to pay that are paid.
 * Unpaid lines are censored: counted, never interpolated. shortcut: a line paid before the closing (impossible today) is not
 * guarded and would give a negative hour; add a guard if payments ever become back-datable.
 */
export function closeToPaid(closedAt: Date, lines: readonly { payable_vnd: bigint; paid_at: Date | null }[]) {
  const withMoney = lines.filter((l) => l.payable_vnd > ZERO)
  const waits = withMoney.flatMap((l) => (l.paid_at ? [BigInt(l.paid_at.getTime() - closedAt.getTime())] : [])).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const censored = withMoney.length - waits.length
  if (waits.length === 0) return { state: 'missing' as const, censored }
  return { state: 'ok' as const, median: percentileHours(waits, 1, 2), p90: percentileHours(waits, 9, 10), n: waits.length, censored }
}

export interface FirstPassLine {
  leaf_net_kg: string
  payable_vnd: bigint
  paid_at: Date | null
  voided_in_window: boolean
  adjusted_after_close: boolean
}

/**
 * `settlement.line_first_pass_rate@1` (WP24-01 conditions b, c, d): of the lines with leaf, the share with no VOIDED ticket of the
 * household in the period's days, no ADJUSTMENT after the closing, and paid when there is money to pay. A line fails at the first
 * condition it breaks, in that order. Lines with nothing to pay pass (d) by definition and are counted apart.
 */
export function firstPass(lines: readonly FirstPassLine[]) {
  const considered = lines.filter((l) => Number(l.leaf_net_kg) > 0)
  const failedBy = { b: 0, c: 0, d: 0 }
  let passed = 0
  for (const l of considered) {
    if (l.voided_in_window) failedBy.b += 1
    else if (l.adjusted_after_close) failedBy.c += 1
    else if (l.payable_vnd > ZERO && !l.paid_at) failedBy.d += 1
    else passed += 1
  }
  return { ratio: ratioOf(passed, considered.length), passed, lines: considered.length, failed_by: failedBy, zero_payable_lines: considered.filter((l) => l.payable_vnd === ZERO).length }
}

export interface PeriodClosingFact {
  date_to: string
  status: 'DRAFT' | 'CLOSED'
  closed_at: Date | null
}

/**
 * `period_closed_on_time_rate@1`: of the periods whose last day is in the window, the share closed before the deadline
 * (the deadline is the end of the last day plus `days` whole days, and a closing exactly at the deadline is late). A draft counts as late from its deadline on; before that
 * it is not in the count yet, so a period that still has time does not lower the rate.
 */
export function closedOnTime(periods: readonly PeriodClosingFact[], asOf: Date, days: number) {
  const deadlineOf = (dateTo: string) => Date.parse(`${dateTo}T00:00:00+07:00`) + (1 + days) * 24 * 60 * 60 * 1000
  let onTime = 0
  let lateClosed = 0
  let openOverdue = 0
  for (const p of periods) {
    const deadline = deadlineOf(p.date_to)
    // Read as of `asOf`: a period closed after that instant was still a draft then, so a later closing cannot change a figure already stored.
    if (p.status === 'CLOSED' && p.closed_at && p.closed_at.getTime() <= asOf.getTime()) {
      if (p.closed_at.getTime() < deadline) onTime += 1
      else lateClosed += 1
    } else if (asOf.getTime() >= deadline) openOverdue += 1
  }
  return { ratio: ratioOf(onTime, onTime + lateClosed + openOverdue), on_time: onTime, late_closed: lateClosed, open_overdue: openOverdue }
}

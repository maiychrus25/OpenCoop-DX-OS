// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Vietnam has no daylight saving time, so a fixed +07:00 offset is exact. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000
export const BUDGET_WARN_RATIO = 0.8

/** USD held against the month while an external-provider run is still going. */
export const RUN_RESERVE_USD = 0.05
/** A reservation older than this no longer counts (a crashed run must not hold money for ever). */
export const RESERVATION_TTL_MINUTES = 60

/** `unconfigured`: no limit set (not blocked). `unknown_error`: the budget could not be read (blocked, like `exhausted`). */
export type BudgetLevel = 'unconfigured' | 'ok' | 'warn' | 'exhausted' | 'unknown_error'

/** Whether the agent must make no paid call at this level. */
export function blocksPaidCalls(level: BudgetLevel): boolean {
  return level === 'exhausted' || level === 'unknown_error'
}

/** The Vietnam calendar month of `now`, as `YYYY-MM`. */
export function vnMonth(now: Date): string {
  const local = new Date(now.getTime() + VN_OFFSET_MS)
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}`
}

/** [start, end) of a `YYYY-MM` month in Vietnam time, as instants. */
export function vnMonthBounds(month: string): { start: Date; end: Date } {
  const [year, monthIndex] = month.split('-').map(Number)
  return {
    start: new Date(Date.UTC(year, monthIndex - 1, 1) - VN_OFFSET_MS),
    end: new Date(Date.UTC(year, monthIndex, 1) - VN_OFFSET_MS),
  }
}

/** The Vietnam calendar day of `now`, as `YYYY-MM-DD`. */
export function vnDay(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)
}

/** Start of the Vietnam calendar day of `now`, as an instant. */
export function vnDayStart(now: Date): Date {
  return new Date(Date.parse(`${vnDay(now)}T00:00:00.000Z`) - VN_OFFSET_MS)
}

/** The last 24 hours cost more than this many times the daily mean of the days before them. */
export const SPIKE_FACTOR = 3
/** Days before the last 24 hours that make the daily mean. */
export const SPIKE_BASELINE_DAYS = 7

/** Provisional (product owner to confirm): the baseline (the 7 x 24 hours before the last 24 hours, which can touch eight Vietnam calendar days) needs measured spending on at least this many distinct Vietnam days. */
export const SPIKE_MIN_BASELINE_DAYS = 3
/** Provisional (product owner to confirm): the last 24 hours must cost at least this many USD to be called a spike. */
export const SPIKE_MIN_USD = 0.5

/**
 * A spike needs all three: (a) measured spending on at least SPIKE_MIN_BASELINE_DAYS days of the baseline, (b) the last 24 hours cost at
 * least SPIKE_MIN_USD, (c) they cost more than SPIKE_FACTOR times the baseline's daily mean (total / 7). The decision uses measured cost
 * only; runs of unknown cost are counted apart and named in the alert. A mean of 0 is never a spike.
 */
export function isSpendSpike(last24h: number, baselineTotal: number, baselineDays: number): boolean {
  const dailyMean = baselineTotal / SPIKE_BASELINE_DAYS
  return baselineDays >= SPIKE_MIN_BASELINE_DAYS && last24h >= SPIKE_MIN_USD && dailyMean > 0 && last24h > SPIKE_FACTOR * dailyMean
}

/** `unconfigured` when the cooperative has no budget; `warn` from 80%; `exhausted` from 100%. */
export function budgetLevel(limit: number | null, spent: number): BudgetLevel {
  if (limit === null) return 'unconfigured'
  if (spent >= limit) return 'exhausted'
  if (spent >= limit * BUDGET_WARN_RATIO) return 'warn'
  return 'ok'
}

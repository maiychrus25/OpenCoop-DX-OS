// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export { vnDayOf } from '@/domain/shared/local-day'

/** Midnight of a `YYYY-MM-DD` Vietnam calendar day. */
export function vnDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+07:00`)
}

/** Whether a `YYYY-MM-DD` string is a real calendar day (2026-02-31 is not). */
export function isRealDay(day: string): boolean {
  const parsed = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day)
}

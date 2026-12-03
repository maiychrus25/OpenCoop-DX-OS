// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

const DAY_MS = 24 * 60 * 60 * 1000
const dayInVietnam = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })

/** The calendar day of an instant in the app's local time, as `YYYY-MM-DD`; these strings sort in date order. */
export function localDay(at: Date | string): string {
  return dayInVietnam.format(new Date(at))
}

/** The Vietnam calendar day of an instant, `YYYY-MM-DD`. */
export function vnDayOf(instant: Date): string {
  return dayInVietnam.format(instant)
}

/** The last moment of a Vietnam calendar day. */
export function endOfVnDay(day: string): Date {
  return new Date(new Date(`${day}T00:00:00+07:00`).getTime() + DAY_MS - 1)
}

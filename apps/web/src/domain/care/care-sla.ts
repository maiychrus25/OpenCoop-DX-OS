// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * The working-hours clocks of a care ticket (WP09-02). Pure: no clock, no database.
 * Known gap: the calendar has no public holidays (a holiday counts as a working day).
 */
export interface CareSlaCalendar {
  /** Minutes east of UTC; 420 is Vietnam (UTC+7, no daylight saving). */
  utcOffsetMinutes: number
  /** 0 = Sunday ... 6 = Saturday, in local time. */
  workDays: readonly number[]
  /** Minutes after local midnight. */
  openMinute: number
  closeMinute: number
}

/** Monday to Saturday, 07:30 to 17:30, Vietnam time. */
export const CARE_SLA_CALENDAR: CareSlaCalendar = { utcOffsetMinutes: 420, workDays: [1, 2, 3, 4, 5, 6], openMinute: 450, closeMinute: 1050 }
export const CARE_RESPONSE_TARGET_MIN = 240
export const CARE_RESOLUTION_TARGET_MIN = 960
export const SLA_WARNING_RATIO = 0.75

const MINUTE_MS = 60_000
const DAY_MIN = 1440

/** Whole working minutes in [from, to): the time outside the working hours, on Sundays and before `from` does not count. 0 when `to` is not after `from`. */
export function businessMinutesBetween(from: Date, to: Date, cal: CareSlaCalendar = CARE_SLA_CALENDAR): number {
  const a = from.getTime() / MINUTE_MS + cal.utcOffsetMinutes
  const b = to.getTime() / MINUTE_MS + cal.utcOffsetMinutes
  if (!(b > a)) return 0
  let total = 0
  for (let day = Math.floor(a / DAY_MIN); day <= Math.floor(b / DAY_MIN); day++) {
    // 1970-01-01 was a Thursday.
    if (!cal.workDays.includes((((day + 4) % 7) + 7) % 7)) continue
    const start = Math.max(a, day * DAY_MIN + cal.openMinute)
    const end = Math.min(b, day * DAY_MIN + cal.closeMinute)
    if (end > start) total += end - start
  }
  return Math.floor(total)
}

export type SlaState = 'on_track' | 'warning' | 'breached' | 'met' | 'paused' | 'not_applicable'
export interface SlaClock {
  state: SlaState
  elapsedMinutes: number
  targetMinutes: number
}

export interface CareSlaTicket {
  openedAt: Date
  firstResponseAt: Date | null
  pausedAt: Date | null
  pausedBusinessMinutes: number
  closedAt: Date | null
  closeKind: 'resolved' | 'released' | 'source_closed' | null
}

const running = (elapsed: number, target: number): SlaState => (elapsed >= target ? 'breached' : elapsed >= target * SLA_WARNING_RATIO ? 'warning' : 'on_track')
const finished = (elapsed: number, target: number): SlaState => (elapsed <= target ? 'met' : 'breached')

/**
 * The response clock runs from the opening to the first staff answer and never pauses. The resolution clock runs to the close and does not count
 * the paused business minutes (the stored ones plus nothing for a pause that is still on: it stops at `pausedAt`). A ticket that went back to the AI
 * or whose chat closed (`released`, `source_closed`) has no resolution clock, and no response clock either when nobody answered.
 */
export function careSlaState(t: CareSlaTicket, now: Date, cal: CareSlaCalendar = CARE_SLA_CALENDAR): { response: SlaClock; resolution: SlaClock } {
  const notResolved = t.closeKind === 'released' || t.closeKind === 'source_closed'
  const end = t.closedAt ?? now

  const responseEnd = t.firstResponseAt ?? t.closedAt
  const responseElapsed = businessMinutesBetween(t.openedAt, responseEnd ?? now, cal)
  const response: SlaClock = {
    state: responseEnd === null ? running(responseElapsed, CARE_RESPONSE_TARGET_MIN) : t.firstResponseAt === null && notResolved ? 'not_applicable' : finished(responseElapsed, CARE_RESPONSE_TARGET_MIN),
    elapsedMinutes: responseElapsed,
    targetMinutes: CARE_RESPONSE_TARGET_MIN,
  }

  const stop = t.pausedAt !== null && t.pausedAt < end ? t.pausedAt : end
  const resolutionElapsed = Math.max(0, businessMinutesBetween(t.openedAt, stop, cal) - t.pausedBusinessMinutes)
  const resolution: SlaClock = {
    state: notResolved ? 'not_applicable' : t.closedAt !== null ? finished(resolutionElapsed, CARE_RESOLUTION_TARGET_MIN) : t.pausedAt !== null ? 'paused' : running(resolutionElapsed, CARE_RESOLUTION_TARGET_MIN),
    elapsedMinutes: resolutionElapsed,
    targetMinutes: CARE_RESOLUTION_TARGET_MIN,
  }
  return { response, resolution }
}

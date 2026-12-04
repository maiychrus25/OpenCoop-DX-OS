// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { endOfVnDay, localDay, vnDayOf } from '@/domain/shared/local-day'

describe('localDay', () => {
  it('formats both Date and string inputs as YYYY-MM-DD in Asia/Ho_Chi_Minh', () => {
    expect(localDay(new Date('2026-12-31T16:59:59.999Z'))).toBe('2026-12-31')
    expect(localDay(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01')
    expect(localDay('2026-11-10T18:30:00.000Z')).toBe('2026-11-11')
    expect(localDay('2026-11-10T00:00:00.000Z')).toBe('2026-11-10')
  })
})

describe('vnDayOf', () => {
  it('returns the Vietnam calendar day across UTC midnight boundaries', () => {
    expect(vnDayOf(new Date('2026-11-27T16:59:59.999Z'))).toBe('2026-11-27')
    expect(vnDayOf(new Date('2026-11-27T17:00:00.000Z'))).toBe('2026-11-28')
  })

  it('handles year-end and leap-day transitions in Vietnam time', () => {
    expect(vnDayOf(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01')
    expect(vnDayOf(new Date('2024-02-28T17:00:00.000Z'))).toBe('2024-02-29')
  })
})

describe('endOfVnDay', () => {
  it('returns the last millisecond (23:59:59.999+07:00) of the Vietnam day', () => {
    const end = endOfVnDay('2026-11-27')
    expect(end.toISOString()).toBe('2026-11-27T16:59:59.999Z')
    expect(vnDayOf(end)).toBe('2026-11-27')
    expect(vnDayOf(new Date(end.getTime() + 1))).toBe('2026-11-28')
  })

  it('handles year-end and leap-day boundaries', () => {
    const yearEnd = endOfVnDay('2026-12-31')
    expect(yearEnd.toISOString()).toBe('2026-12-31T16:59:59.999Z')
    expect(vnDayOf(new Date(yearEnd.getTime() + 1))).toBe('2027-01-01')

    const leapDay = endOfVnDay('2024-02-29')
    expect(leapDay.toISOString()).toBe('2024-02-29T16:59:59.999Z')
    expect(vnDayOf(new Date(leapDay.getTime() + 1))).toBe('2024-03-01')
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { businessMinutesBetween, careSlaState, CARE_SLA_CALENDAR, type CareSlaTicket } from '@/domain/care/care-sla'

// Vietnam time is UTC+7: 2026-12-05 is a Saturday, 2026-12-06 a Sunday, 2026-12-07 a Monday.
const vn = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`)
const ticket = (over: Partial<CareSlaTicket> = {}): CareSlaTicket => ({ openedAt: vn('2026-12-07', '08:00'), firstResponseAt: null, pausedAt: null, pausedBusinessMinutes: 0, closedAt: null, closeKind: null, ...over })

describe('businessMinutesBetween', () => {
  it('Saturday 17:00 + 240 min response is due Monday 11:00', () => {
    // 30 minutes are left on Saturday (to 17:30), Sunday is skipped, 210 more start at Monday 07:30. (The plan said 10:00: its arithmetic was off by an hour.)
    expect(businessMinutesBetween(vn('2026-12-05', '17:00'), vn('2026-12-07', '11:00'))).toBe(240)
    expect(businessMinutesBetween(vn('2026-12-05', '17:00'), vn('2026-12-07', '10:59'))).toBe(239)
  })

  it('Sunday is not counted', () => {
    expect(businessMinutesBetween(vn('2026-12-06', '00:00'), vn('2026-12-06', '23:59'))).toBe(0)
    expect(businessMinutesBetween(vn('2026-12-05', '07:30'), vn('2026-12-07', '07:30'))).toBe(600)
  })

  it('midnight in UTC+7, not UTC', () => {
    // 2026-12-05T20:00Z is Sunday 03:00 in Vietnam; 2026-12-05T23:30Z is Sunday 06:30. Neither is working time even though UTC says Saturday.
    expect(businessMinutesBetween(new Date('2026-12-05T20:00:00Z'), new Date('2026-12-05T23:59:00Z'))).toBe(0)
    // Monday 00:30 UTC is Monday 07:30 in Vietnam: the day starts there.
    expect(businessMinutesBetween(new Date('2026-12-07T00:30:00Z'), new Date('2026-12-07T01:30:00Z'))).toBe(60)
    expect(CARE_SLA_CALENDAR.utcOffsetMinutes).toBe(420)
  })

  it('counts nothing outside the hours, nothing backwards, and is whole minutes', () => {
    expect(businessMinutesBetween(vn('2026-12-07', '17:30'), vn('2026-12-08', '07:30'))).toBe(0)
    expect(businessMinutesBetween(vn('2026-12-07', '09:00'), vn('2026-12-07', '08:00'))).toBe(0)
    expect(businessMinutesBetween(new Date('2026-12-07T01:00:00Z'), new Date('2026-12-07T01:00:59Z'))).toBe(0)
  })
})

describe('careSlaState', () => {
  it('pause stops only the resolution clock', () => {
    const t = ticket({ pausedAt: vn('2026-12-07', '09:00'), pausedBusinessMinutes: 0 })
    const s = careSlaState(t, vn('2026-12-07', '16:00'))
    expect(s.resolution).toEqual({ state: 'paused', elapsedMinutes: 60, targetMinutes: 960 })
    expect(s.response.state).toBe('breached') // 480 business minutes without an answer: the response clock kept running
    expect(s.response.elapsedMinutes).toBe(480)
  })

  it('subtracts the paused business minutes already stored', () => {
    const s = careSlaState(ticket({ pausedBusinessMinutes: 120 }), vn('2026-12-07', '12:00'))
    expect(s.resolution.elapsedMinutes).toBe(120)
  })

  it('warning at 75%', () => {
    const open = vn('2026-12-07', '08:00')
    expect(careSlaState(ticket({ openedAt: open }), new Date(open.getTime() + 179 * 60_000)).response.state).toBe('on_track')
    expect(careSlaState(ticket({ openedAt: open }), new Date(open.getTime() + 180 * 60_000)).response.state).toBe('warning')
    expect(careSlaState(ticket({ openedAt: open }), new Date(open.getTime() + 240 * 60_000)).response.state).toBe('breached')
    expect(careSlaState(ticket({ openedAt: open }), vn('2026-12-07', '17:00')).resolution.state).toBe('on_track')
    expect(careSlaState(ticket({ openedAt: vn('2026-12-05', '12:00') }), vn('2026-12-07', '17:00')).resolution.state).toBe('warning')
    expect(careSlaState(ticket({ openedAt: vn('2026-12-01', '07:30') }), vn('2026-12-07', '17:00')).resolution.state).toBe('breached')
  })

  it('released is not_applicable', () => {
    const closedAt = vn('2026-12-07', '09:00')
    const released = careSlaState(ticket({ closedAt, closeKind: 'released' }), vn('2026-12-08', '09:00'))
    expect(released.resolution.state).toBe('not_applicable')
    expect(released.response.state).toBe('not_applicable') // nobody answered
    const answered = careSlaState(ticket({ closedAt, closeKind: 'source_closed', firstResponseAt: vn('2026-12-07', '08:10') }), vn('2026-12-08', '09:00'))
    expect(answered.resolution.state).toBe('not_applicable')
    expect(answered.response.state).toBe('met')
  })

  it('a resolved ticket is met or breached at its close, and a close while paused stops at the pause', () => {
    const resolved = careSlaState(ticket({ firstResponseAt: vn('2026-12-07', '08:30'), closedAt: vn('2026-12-07', '12:00'), closeKind: 'resolved' }), vn('2026-12-20', '09:00'))
    expect(resolved.response).toMatchObject({ state: 'met', elapsedMinutes: 30 })
    expect(resolved.resolution).toMatchObject({ state: 'met', elapsedMinutes: 240 })
    const late = careSlaState(ticket({ openedAt: vn('2026-12-01', '07:30'), firstResponseAt: vn('2026-12-01', '13:00'), closedAt: vn('2026-12-07', '12:00'), closeKind: 'resolved' }), vn('2026-12-20', '09:00'))
    expect(late.response.state).toBe('breached')
    expect(late.resolution.state).toBe('breached')
    const pausedThenClosed = careSlaState(ticket({ pausedAt: vn('2026-12-07', '09:00'), closedAt: vn('2026-12-08', '12:00'), closeKind: 'resolved' }), vn('2026-12-20', '09:00'))
    expect(pausedThenClosed.resolution).toMatchObject({ state: 'met', elapsedMinutes: 60 })
  })
})

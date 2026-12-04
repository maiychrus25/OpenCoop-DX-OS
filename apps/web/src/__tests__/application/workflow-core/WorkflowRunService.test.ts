/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { decodeCursor, encodeCursor } from '@/application/workflow-core/WorkflowRunService'
import { correlationIdOf, eventIdOf, parseCorrelationId } from '@/domain/workflow-core/run-view'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))

describe('the cursor', () => {
  const key = { createdAt: '2026-12-04 10:00:00.123456+00', op: 'care.nudge_staff', subject: 'event:9', day: '2000-01-01' }
  test('round-trips the position, microseconds included', () => {
    expect(decodeCursor(encodeCursor(key))).toEqual(key)
  })
  test.each([
    ['not base64 json', 'abc'],
    ['a json that is not four strings', Buffer.from(JSON.stringify(['a', 'b'])).toString('base64url')],
    ['a timestamp that is not one', Buffer.from(JSON.stringify(['now()', 'op', 's', '2000-01-01'])).toString('base64url')],
    ['a day that is not one', Buffer.from(JSON.stringify([key.createdAt, 'op', 's', "x'); DROP"])).toString('base64url')],
    ['a part that is too long', Buffer.from(JSON.stringify([key.createdAt, 'o'.repeat(201), 's', '2000-01-01'])).toString('base64url')],
  ])('refuses %s', (_n, value) => {
    expect(() => decodeCursor(value)).toThrow("Invalid field 'cursor'")
  })
})

describe('the correlation id', () => {
  test('is outbox:<id> for an event run and schedule:<op>:<day> for a scheduled one', () => {
    expect(correlationIdOf({ eventId: 41, op: 'care.nudge_staff', day: '2000-01-01', subject: 'event:41' })).toBe('outbox:41')
    expect(correlationIdOf({ eventId: null, op: 'care.daily_digest', day: '2026-12-03', subject: 'digest' })).toBe('schedule:care.daily_digest:2026-12-03')
  })
  test('an old event row (no event_id) takes its event from the event:<n> subject, so it joins the run of that event', () => {
    expect(correlationIdOf({ eventId: null, op: 'care.nudge_staff', day: '2000-01-01', subject: 'event:77' })).toBe('outbox:77')
    expect(eventIdOf({ eventId: null, subject: 'event:77' })).toBe(77)
  })
  test('an old event row with an odd subject gets a correlation that matches only itself, not the shared key day of every old run', () => {
    const odd = correlationIdOf({ eventId: null, op: 'care.handoff_notify', day: '2000-01-01', subject: 'weird subject' })
    expect(odd).toBe('run:care.handoff_notify:2000-01-01:weird subject')
    expect(parseCorrelationId(odd)).toEqual({ kind: 'row', op: 'care.handoff_notify', day: '2000-01-01', subject: 'weird subject' })
    expect(correlationIdOf({ eventId: null, op: 'care.handoff_notify', day: '2000-01-01', subject: 'weird other' })).not.toBe(odd)
  })
  test('an old scheduled row with another subject gets the row form, so its id matches only that row', () => {
    const odd = correlationIdOf({ eventId: null, op: 'care.daily_digest', day: '2020-01-01', subject: 'old-digest' })
    expect(odd).toBe('run:care.daily_digest:2020-01-01:old-digest')
    expect(parseCorrelationId(odd)).toEqual({ kind: 'row', op: 'care.daily_digest', day: '2020-01-01', subject: 'old-digest' })
    expect(correlationIdOf({ eventId: null, op: 'care.demand_signals', day: '2020-01-06', subject: 'demand' })).toBe('schedule:care.demand_signals:2020-01-06')
  })
  test('parses the three forms and nothing else', () => {
    expect(parseCorrelationId('outbox:41')).toEqual({ kind: 'outbox', eventId: 41 })
    expect(parseCorrelationId('schedule:care.daily_digest:2026-12-03')).toEqual({ kind: 'schedule', op: 'care.daily_digest', day: '2026-12-03' })
    for (const bad of ['outbox:0', 'outbox:-1', 'outbox:1x', 'outbox:99999999999999999999', 'schedule:x', 'x', '', 'schedule:care.nudge_staff:2026-12-03', 'run:care.feedback_asked:2026-12-03:s', 'run:care.daily_digest:2026-02-30:s']) expect(parseCorrelationId(bad)).toBeNull()
  })
  test('a schedule day that does not exist is refused here, so the answer is a 400 and never a database error', () => {
    for (const day of ['2026-02-30', '2026-13-45', '2026-00-10', '2025-02-29']) expect(parseCorrelationId(`schedule:care.daily_digest:${day}`)).toBeNull()
    expect(parseCorrelationId('schedule:care.daily_digest:2028-02-29')).not.toBeNull() // a leap day exists
  })
})

describe('a cursor with a date that does not exist', () => {
  const make = (createdAt: string, day: string) => Buffer.from(JSON.stringify([createdAt, 'care.nudge_staff', 's', day])).toString('base64url')
  test.each([
    ['a day', make('2026-12-04 10:00:00.1+00', '2026-02-30')],
    ['a created_at date', make('2026-02-30 10:00:00.1+00', '2026-02-01')],
    ['a created_at hour', make('2026-12-04 25:00:00+00', '2026-02-01')],
    ['a created_at minute', make('2026-12-04 10:61:00+00', '2026-02-01')],
  ])('is refused for %s with the documented error', (_n, value) => {
    expect(() => decodeCursor(value)).toThrow("Invalid field 'cursor'")
  })
})

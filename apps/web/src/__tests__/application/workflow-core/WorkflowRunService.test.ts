/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { decodeCursor, encodeCursor } from '@/application/workflow-core/WorkflowRunService'
import { correlationIdOf, parseCorrelationId } from '@/domain/workflow-core/run-view'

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
    expect(correlationIdOf({ eventId: 41, op: 'care.nudge_staff', day: '2000-01-01' })).toBe('outbox:41')
    expect(correlationIdOf({ eventId: null, op: 'care.daily_digest', day: '2026-12-03' })).toBe('schedule:care.daily_digest:2026-12-03')
  })
  test('parses both forms and nothing else', () => {
    expect(parseCorrelationId('outbox:41')).toEqual({ kind: 'outbox', eventId: 41 })
    expect(parseCorrelationId('schedule:care.daily_digest:2026-12-03')).toEqual({ kind: 'schedule', op: 'care.daily_digest', day: '2026-12-03' })
    for (const bad of ['outbox:0', 'outbox:-1', 'outbox:1x', 'outbox:99999999999999999999', 'schedule:x', 'x', '']) expect(parseCorrelationId(bad)).toBeNull()
  })
})

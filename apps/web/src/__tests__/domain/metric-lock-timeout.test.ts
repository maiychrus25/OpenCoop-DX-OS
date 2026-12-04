// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isLockTimeout } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))

describe('isLockTimeout', () => {
  it('knows the lock timeout of Postgres (55P03) by the engine code P2010, in meta or in the message', () => {
    expect(isLockTimeout({ code: 'P2010', meta: { code: '55P03', message: 'canceling statement due to lock timeout' } })).toBe(true)
    expect(isLockTimeout({ code: 'P2010', message: 'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`' })).toBe(true)
  })

  it('does not take another failure for it', () => {
    expect(isLockTimeout({ code: 'P2010', meta: { code: '42P01', message: 'relation missing' } })).toBe(false)
    expect(isLockTimeout({ code: 'P2002', meta: { code: '55P03' } })).toBe(false)
    expect(isLockTimeout(new Error('db down'))).toBe(false)
    expect(isLockTimeout(null)).toBe(false)
  })
})

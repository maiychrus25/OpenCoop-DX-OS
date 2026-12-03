/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

const transaction = jest.fn(async (work: (tx: unknown) => unknown, _options?: unknown) => work({ freshLeafTicket: { count: jest.fn(async () => 0) }, settlementPeriod: { findFirst: jest.fn(async () => null) } }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: (...args: [(tx: unknown) => unknown, unknown]) => transaction(...args) } }))

import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'

describe('PrismaMetricSource snapshots', () => {
  beforeEach(() => transaction.mockClear())

  it('runs the multi-statement reads in one RepeatableRead transaction with a 30 second timeout', async () => {
    const source = new PrismaMetricSource()
    await source.ticketCounts('htx-1', new Date('2026-11-01T00:00:00Z'), new Date('2026-11-02T00:00:00Z'))
    await source.periodLines('htx-1', 'P1')
    expect(transaction).toHaveBeenCalledTimes(2)
    for (const call of transaction.mock.calls) expect((call as unknown[])[1]).toEqual({ isolationLevel: 'RepeatableRead', timeout: 30_000 })
  })
})

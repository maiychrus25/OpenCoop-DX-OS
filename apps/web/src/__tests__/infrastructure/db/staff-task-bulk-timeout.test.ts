/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: jest.fn() } }))
const transaction = (prisma as unknown as { $transaction: jest.Mock }).$transaction
const TO = { kind: 'user' as const, ref: 'o1', name: 'Cán bộ' }
const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)

describe('PostgresStaffTaskRepository.reassignMany, the transaction budget', () => {
  beforeEach(() => jest.clearAllMocks())

  test('asks for a timeout that grows with the list, above the 5 s default, and stays bounded', async () => {
    transaction.mockResolvedValue([])
    await new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(3), TO, 'user:m1')
    await new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(2000), TO, 'user:m1')
    await new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(200000), TO, 'user:m1')
    const [small, large, huge] = transaction.mock.calls.map((c) => (c[1] as { timeout: number }).timeout)
    expect(small).toBeGreaterThan(5000)
    expect(large).toBeGreaterThan(small)
    expect(huge).toBeLessThanOrEqual(300_000)
  })

  test('a timeout (P2028) is a clear 409 saying nothing was moved, not an unhandled error', async () => {
    transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Transaction already closed', { code: 'P2028', clientVersion: '5.22.0' }))
    await expect(new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(3), TO, 'user:m1')).rejects.toMatchObject({
      code: 'STAFF_TASK_BULK_TIMEOUT',
      message: expect.stringContaining('chưa việc nào được đổi'),
    })
  })

  test('any other failure is not disguised', async () => {
    transaction.mockRejectedValue(new Error('connection lost'))
    await expect(new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(3), TO, 'user:m1')).rejects.toThrow('connection lost')
  })
})

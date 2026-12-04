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

  test('the transaction timeout is fixed at 35 s whatever the size, with the default maxWait', async () => {
    transaction.mockResolvedValue([])
    await new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(3), TO, 'user:m1')
    await new PostgresStaffTaskRepository().reassignMany('TC', 'gone', ids(200), TO, 'user:m1')
    expect(transaction.mock.calls.map((c) => c[1])).toEqual([{ timeout: 35_000, maxWait: 10_000 }, { timeout: 35_000, maxWait: 10_000 }])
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

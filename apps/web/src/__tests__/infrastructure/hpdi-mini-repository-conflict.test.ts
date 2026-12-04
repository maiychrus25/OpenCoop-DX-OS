/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { ConflictError } from '@/domain/errors'
import { PrismaHpdiMiniAssessmentRepository } from '@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository'
import { prisma } from '@/infrastructure/db/prisma.client'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: jest.fn(), $queryRaw: jest.fn() } }))

const snapshot = {
  pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2 as const, answers: { P: 20 as const, D: 10 as const, I: 10 as const },
  inputHash: 'a'.repeat(64), dataStatus: 'synthetic' as const, assessedAt: new Date('2026-12-04T00:00:00Z'), publishedBy: 'u1',
}
const p2002 = () => new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' })
const p2010 = () => new Prisma.PrismaClientKnownRequestError('raw', { code: 'P2010', clientVersion: 'x', meta: { code: '23505' } })

// The transaction client: the conditional UPDATE and the previous-snapshot select succeed, the snapshot INSERT raises the unique violation.
const stubTransaction = (error: unknown) =>
  (prisma.$transaction as jest.Mock).mockImplementation(async (work: (tx: unknown) => unknown) =>
    work({
      $queryRaw: jest.fn().mockResolvedValueOnce([{ responses: {} }]).mockResolvedValueOnce([{ id: 's0' }]),
      $queryRawUnsafe: jest.fn().mockRejectedValue(error),
    }))

describe('publish that loses the race on the latest snapshot', () => {
  it.each([['P2002', p2002], ['P2010 with 23505', p2010]])('%s -> ConflictError ASSESSMENT_SUPERSEDED', async (_name, make) => {
    stubTransaction(make())
    const failure = await new PrismaHpdiMiniAssessmentRepository().publish('htx', 'a1', 1, snapshot).catch((e) => e)
    expect(failure).toBeInstanceOf(ConflictError)
    expect(failure.code).toBe('ASSESSMENT_SUPERSEDED')
  })

  it('any other error passes through unchanged', async () => {
    const other = new Error('db down')
    stubTransaction(other)
    await expect(new PrismaHpdiMiniAssessmentRepository().publish('htx', 'a1', 1, snapshot)).rejects.toBe(other)
  })
})

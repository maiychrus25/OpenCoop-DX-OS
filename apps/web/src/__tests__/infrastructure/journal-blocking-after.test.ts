/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PrismaJournalRepository } from '@/infrastructure/db/journal/PrismaJournalRepository'

jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { journalEntry: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } },
}))

const { prisma } = jest.requireMock('@/infrastructure/db/prisma.client') as { prisma: { journalEntry: { findMany: jest.Mock } } }
const asOf = new Date('2026-12-01T00:00:00Z')

describe('PrismaJournalRepository.findAll with blocking_after', () => {
  beforeEach(() => prisma.journalEntry.findMany.mockClear())

  it('for one parcel, reads every matching entry: no skip, no take', async () => {
    await new PrismaJournalRepository().findAll({ parcel_id: 'p1', blocking_after: asOf })
    const args = prisma.journalEntry.findMany.mock.calls[0][0]
    expect(args.where.activities).toEqual({ some: { safe_harvest_date: { gt: asOf } } })
    expect(args).not.toHaveProperty('take')
    expect(args).not.toHaveProperty('skip')
  })

  it('without a parcel, keeps the normal paging so it can never read every parcel', async () => {
    await new PrismaJournalRepository().findAll({ blocking_after: asOf, limit: 5 })
    const args = prisma.journalEntry.findMany.mock.calls[0][0]
    expect(args).toMatchObject({ skip: 0, take: 5 })
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DeleteJournalEntryUseCase } from '@/application/journal/DeleteJournalEntryUseCase'
import { DeleteParcelUseCase } from '@/application/farm/DeleteParcelUseCase'
import { LegalHoldActiveError } from '@/domain/governance/legal-hold'
import { PrismaJournalRepository } from '@/infrastructure/db/journal/PrismaJournalRepository'
import { PrismaParcelRepository } from '@/infrastructure/db/farm/PrismaParcelRepository'

const order: string[] = []
const holdFindFirst = jest.fn()
const lockQuery = jest.fn()
const tx = {
  $queryRaw: (...a: unknown[]) => (order.push('lock'), lockQuery(...a)),
  legalHold: { findFirst: (...a: unknown[]) => (order.push('read'), holdFindFirst(...a)) },
  journalEntry: {
    findUnique: async () => ({ submitted_role: 'OFFICER', status: 'DRAFT', parcel: { household_id: 'hh-1', parcel_code: 'P1', household: { htx_profile_id: 'p-1' } } }),
    delete: async () => (order.push('delete'), {}),
  },
  parcel: { findUnique: async () => ({ household_id: 'hh-1' }), delete: async () => (order.push('delete'), {}) },
}
const parcelDirectDelete = jest.fn()
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $transaction: (fn: (t: unknown) => unknown) => fn(tx), parcel: { delete: (...a: unknown[]) => parcelDirectDelete(...a) } },
}))

beforeEach(() => {
  jest.clearAllMocks()
  order.length = 0
  lockQuery.mockResolvedValue([])
  holdFindFirst.mockResolvedValue(null)
})

describe('the use cases hand the hold to the port, and only when there is one', () => {
  const journalPort = { findById: jest.fn(), delete: jest.fn() }
  const parcelPort = { findById: jest.fn(), countActiveLotLinks: jest.fn(), delete: jest.fn() }
  beforeEach(() => {
    journalPort.findById.mockResolvedValue({ id: 'e1', household_id: 'hh-1', status: 'DRAFT' })
    parcelPort.findById.mockResolvedValue({ id: 'pc1', household_id: 'hh-1' })
    parcelPort.countActiveLotLinks.mockResolvedValue(0)
  })

  it('switch off (no hold): the port is called with the id alone, exactly as before', async () => {
    await new DeleteJournalEntryUseCase(journalPort as never).execute('e1')
    await new DeleteParcelUseCase(parcelPort as never).execute('pc1')
    expect(journalPort.delete).toHaveBeenCalledWith('e1')
    expect(parcelPort.delete).toHaveBeenCalledWith('pc1')
  })

  it('switch on: the port gets the hold', async () => {
    await new DeleteJournalEntryUseCase(journalPort as never, { htxId: 'p-1' }).execute('e1')
    await new DeleteParcelUseCase(parcelPort as never, { htxId: 'p-1' }).execute('pc1')
    expect(journalPort.delete).toHaveBeenCalledWith('e1', { htxId: 'p-1' })
    expect(parcelPort.delete).toHaveBeenCalledWith('pc1', { htxId: 'p-1' })
  })

  it('a refusal the use case already had (draft only, active lot link) still answers first and the port is not called', async () => {
    parcelPort.countActiveLotLinks.mockResolvedValue(2)
    await expect(new DeleteParcelUseCase(parcelPort as never, { htxId: 'p-1' }).execute('pc1')).rejects.toThrow('không thể xóa')
    journalPort.findById.mockResolvedValue({ id: 'e1', household_id: 'hh-1', status: 'APPROVED' })
    await expect(new DeleteJournalEntryUseCase(journalPort as never, { htxId: 'p-1' }).execute('e1')).rejects.toThrow('Only draft/pending')
    expect(journalPort.delete).not.toHaveBeenCalled()
    expect(parcelPort.delete).not.toHaveBeenCalled()
  })
})

describe.each([
  ['journal entry', () => new PrismaJournalRepository().delete('e1', { htxId: 'p-1' })],
  ['parcel', () => new PrismaParcelRepository().delete('pc1', { htxId: 'p-1' })],
])('the %s repository delete under a hold', (_name, run) => {
  it('locks the cooperative, reads the hold, then deletes, in this order and in one transaction', async () => {
    await run()
    expect(order).toEqual(['lock', 'read', 'delete'])
  })

  it('held: refused with LEGAL_HOLD_ACTIVE and the delete never runs', async () => {
    holdFindFirst.mockResolvedValue({ id: 'h1' })
    const err = await run().catch((e) => e)
    expect(err).toBeInstanceOf(LegalHoldActiveError)
    expect(order).toEqual(['lock', 'read'])
  })

  it('the hold read fails: refused (503) and the delete never runs', async () => {
    holdFindFirst.mockRejectedValue(new Error('db down'))
    await expect(run()).rejects.toMatchObject({ code: 'POLICY_CHECK_UNAVAILABLE' })
    expect(order).not.toContain('delete')
  })
})

describe('the parcel repository without a hold', () => {
  it('deletes directly with no lock and no hold read (switch off)', async () => {
    await new PrismaParcelRepository().delete('pc1')
    expect(parcelDirectDelete).toHaveBeenCalledWith({ where: { id: 'pc1' } })
    expect(order).toEqual([])
  })

  it('the journal repository without a hold neither locks nor reads', async () => {
    await new PrismaJournalRepository().delete('e1')
    expect(order).toEqual(['delete'])
  })
})

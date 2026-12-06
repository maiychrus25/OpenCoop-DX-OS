/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ApproveHarvestUseCase } from '@/application/farm/approve-harvest-usecase'
import { CreateLotUseCase } from '@/application/lot/CreateLotUseCase'

const DAY = 24 * 60 * 60 * 1000
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY)

type Entry = { status: string; entry_date: Date; cycle_id: null; activities: { safe_harvest_date: Date | null }[] }
const entry = (entryOffset: number, safeOffset: number | null): Entry => ({
  status: 'APPROVED', entry_date: at(entryOffset), cycle_id: null, activities: [{ safe_harvest_date: safeOffset === null ? null : at(safeOffset) }],
})

/** A journal that answers like PrismaJournalRepository.findAll: newest entry date first, then one page of `limit` (default 20). */
function journalOf(all: Entry[]) {
  const findAll = jest.fn(async (f: { page?: number; limit?: number; blocking_after?: Date }) => {
    const rows = all
      .filter((e) => !f.blocking_after || e.activities.some((a) => a.safe_harvest_date && a.safe_harvest_date > f.blocking_after!))
      .sort((a, b) => b.entry_date.getTime() - a.entry_date.getTime())
    // With the blocking filter the page limit does not apply: every entry that can still matter is returned.
    const page = f.blocking_after ? rows : rows.slice(((f.page ?? 1) - 1) * (f.limit ?? 20), (f.page ?? 1) * (f.limit ?? 20))
    return { entries: page, total: rows.length }
  })
  return { findAll }
}

// One spray done 10 days ago, safe in 4 days, then 105 later entries that are not sprays (no safe date).
const sprayThenManyOthers = () => [entry(-10, 4), ...Array.from({ length: 105 }, (_, i) => entry(-9 + i * 0.05, null))]

describe('the withdrawal check reads every spray of the parcel, not the newest 100 entries', () => {
  it('approve-harvest refuses a parcel whose spray is hidden behind 105 later entries of other kinds', async () => {
    const parcelPort = { findById: jest.fn(async () => ({ id: 'p1', parcel_code: 'A1' })), approveHarvest: jest.fn(async () => ({ id: 'p1' })) }
    const useCase = new ApproveHarvestUseCase(parcelPort as never, journalOf(sprayThenManyOthers()) as never, { broadcastHarvestApproved: jest.fn() } as never)
    await expect(useCase.execute('p1', 'o1', 'officer')).rejects.toThrow('Chưa qua thời gian cách ly')
    expect(parcelPort.approveHarvest).not.toHaveBeenCalled()
  })

  it('create-lot refuses the same parcel', async () => {
    const lotPort = { cycleForLine: jest.fn(async () => null), create: jest.fn(async () => ({ id: 'l1' })) }
    const parcelPort = { findById: jest.fn(async () => ({ id: 'p1', parcel_code: 'A1', status: 'TENDING' })) }
    const useCase = new CreateLotUseCase(lotPort as never, parcelPort as never, journalOf(sprayThenManyOthers()) as never)
    await expect(useCase.execute({ commodity: 'Chè', harvest_date: at(0), parcel_ids: ['p1'], htx_profile_id: 'h', created_by_id: 'u' } as never)).rejects.toThrow('WITHDRAWAL_NOT_PASSED')
    expect(lotPort.create).not.toHaveBeenCalled()
  })

  it('still allows a parcel whose only spray is over, behind the same 105 entries', async () => {
    const parcelPort = { findById: jest.fn(async () => ({ id: 'p1', parcel_code: 'A1' })), approveHarvest: jest.fn(async () => ({ id: 'p1' })) }
    const entries = [entry(-30, -16), ...Array.from({ length: 105 }, (_, i) => entry(-9 + i * 0.05, null))]
    const useCase = new ApproveHarvestUseCase(parcelPort as never, journalOf(entries) as never, { broadcastHarvestApproved: jest.fn() } as never)
    await expect(useCase.execute('p1', 'o1', 'officer')).resolves.toBeDefined()
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when WITHDRAWAL_TEST_DATABASE_URL is set:
//   WITHDRAWAL_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/withdrawal-all-sprays-postgres.integration.test.ts
// It never runs in the normal suite, which has no database.

export {} // a module of its own: `url` and `maybe` do not clash with the other suites

const url = process.env.WITHDRAWAL_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

maybe('the withdrawal check on a real Postgres reads every spray of the parcel', () => {
  let prisma: import('@prisma/client').PrismaClient
  let approve: import('@/application/farm/approve-harvest-usecase').ApproveHarvestUseCase
  let createLot: import('@/application/lot/CreateLotUseCase').CreateLotUseCase

  const run = String(Date.now())
  const DAY = 86_400_000
  let htxId = ''
  let householdId = ''

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaParcelRepository } = require('@/infrastructure/db/farm/PrismaParcelRepository')
    const { PrismaJournalRepository } = require('@/infrastructure/db/journal/PrismaJournalRepository')
    const { PrismaLotRepository } = require('@/infrastructure/db/lot/PrismaLotRepository')
    const { ApproveHarvestUseCase } = require('@/application/farm/approve-harvest-usecase')
    const { CreateLotUseCase } = require('@/application/lot/CreateLotUseCase')
    approve = new ApproveHarvestUseCase(new PrismaParcelRepository(), new PrismaJournalRepository(), { broadcastHarvestApproved: async () => undefined })
    createLot = new CreateLotUseCase(new PrismaLotRepository(), new PrismaParcelRepository(), new PrismaJournalRepository())
    htxId = (await prisma.htxProfile.create({ data: { name: 'HTX thử', address: 'x', crop_types: [], htx_code: `W${run.slice(-5)}` } })).id
    householdId = (await prisma.household.create({ data: { name: 'Hộ A', phone: `09${run.slice(-8)}`, htx_profile_id: htxId } })).id
  })

  afterAll(async () => { await prisma.$disconnect() })

  let seq = 0
  /** A parcel with one spray 10 days ago (safe `safeInDays` from now), then 105 later entries that are not sprays. */
  const parcelWithSprayBehindManyEntries = async (safeInDays: number) => {
    seq += 1
    const parcel = await prisma.parcel.create({ data: { parcel_code: `W-${run}-${seq}`, household_id: householdId, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    await prisma.journalEntry.create({
      data: { parcel_id: parcel.id, entry_date: new Date(Date.now() - 10 * DAY), activity_type: 'SPRAYING', performed_by: 'Hộ A', submitted_role: 'FARMER', status: 'APPROVED',
        activities: { create: { activity_detail: 'Phun thuốc', withdrawal_days: 14, safe_harvest_date: new Date(Date.now() + safeInDays * DAY) } } },
    })
    for (let i = 0; i < 105; i += 1) {
      await prisma.journalEntry.create({
        data: { parcel_id: parcel.id, entry_date: new Date(Date.now() - 9 * DAY + i * 3_600_000), activity_type: 'OTHER', performed_by: 'Hộ A', submitted_role: 'FARMER', status: 'APPROVED',
          activities: { create: { activity_detail: 'Làm cỏ' } } },
      })
    }
    return parcel
  }

  it('approve-harvest refuses a spray still inside its interval, behind 105 later entries of other kinds', async () => {
    const parcel = await parcelWithSprayBehindManyEntries(4)
    await expect(approve.execute(parcel.id, 'off-1', 'officer')).rejects.toThrow('Chưa qua thời gian cách ly')
    expect((await prisma.parcel.findUniqueOrThrow({ where: { id: parcel.id } })).status).toBe('TENDING')
  })

  it('create-lot refuses the same parcel', async () => {
    const parcel = await parcelWithSprayBehindManyEntries(4)
    await expect(createLot.execute({ commodity: 'Chè', harvest_date: new Date(), parcel_ids: [parcel.id], htx_profile_id: htxId, created_by_id: 'off-1' })).rejects.toThrow('WITHDRAWAL_NOT_PASSED')
    expect(await prisma.lotParcel.count({ where: { parcel_id: parcel.id } })).toBe(0)
  })

  it('still lets a parcel through whose spray interval is over, behind the same 105 entries', async () => {
    const parcel = await parcelWithSprayBehindManyEntries(-1)
    await expect(approve.execute(parcel.id, 'off-1', 'officer')).resolves.toBeDefined()
  })
})

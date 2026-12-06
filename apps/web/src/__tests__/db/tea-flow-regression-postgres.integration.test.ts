/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied (`bash scripts/db-integration.sh`), and only when
// TEA_FLOW_TEST_DATABASE_URL is set. The cases of WP13-03 that the neighbouring suites do not already hold: a journal
// replay (U03), a weighing retry after a lost answer (U04), the lot stock bounds (U05), a settlement that follows the
// domain rule and notices a voided ticket (U06), and a reconciliation of the quantities and the money at the end.
// Two cooperatives share every fixture, so every read below also proves that the other one is untouched.

import { randomUUID } from 'crypto'

const url = process.env.TEA_FLOW_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('TEA_FLOW_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('the tea flow, scenarios U03 to U06, on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let ticketRepo: import('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository').PrismaFreshLeafTicketRepository
  let batchRepo: import('@/infrastructure/db/processing/PrismaBatchRepository').PrismaBatchRepository
  let lotRepo: import('@/infrastructure/db/processing/PrismaLotFromBatchesRepository').PrismaLotFromBatchesRepository
  let settlement: import('@/infrastructure/db/ledger/PrismaSettlementRepository').PrismaSettlementRepository
  let CreateTicket: typeof import('@/application/weighing/CreateFreshLeafTicketUseCase').CreateFreshLeafTicketUseCase
  let VoidTicket: typeof import('@/application/weighing/VoidFreshLeafTicketUseCase').VoidFreshLeafTicketUseCase
  let CreateLot: typeof import('@/application/processing/CreateLotFromBatchesUseCase').CreateLotFromBatchesUseCase
  let batches: typeof import('@/application/processing/BatchUseCases')
  let settle: typeof import('@/application/ledger/SettlementUseCases')
  let settleHousehold: typeof import('@/domain/ledger/settlement').settleHousehold
  let inputRepo: import('@/infrastructure/db/ledger/PrismaInputRepository').PrismaInputRepository
  let CreateAdvance: typeof import('@/application/ledger/CreateInputAdvanceUseCase').CreateInputAdvanceUseCase
  let CreateJournal: typeof import('@/application/journal/CreateJournalEntryUseCase').CreateJournalEntryUseCase

  const run = String(Date.now())
  const codeA = `A${run.slice(-5)}`
  const codeB = `B${run.slice(-5)}`
  const ids = { htxA: '', htxB: '', hhA1: '', hhA2: '', hhB1: '', parcelA1: '', parcelA2: '', parcelB1: '', gradeA: '', gradeB: '' }
  const asAccountant = (userId = 'acc-a') => ({ userId, role: 'accountant', htxProfileId: ids.htxA, htxCode: codeA })
  const asManagerA = () => ({ userId: 'mgr-a', role: 'manager', htxProfileId: ids.htxA, htxCode: codeA, userName: 'Trưởng HTX A' })
  const asManagerB = () => ({ userId: 'mgr-b', role: 'manager', htxProfileId: ids.htxB, htxCode: codeB, userName: 'Trưởng HTX B' })
  const asOfficerA = () => ({ userId: 'off-a', role: 'officer', htxProfileId: ids.htxA, htxCode: codeA })
  const asOfficerB = () => ({ userId: 'off-b', role: 'officer', htxProfileId: ids.htxB, htxCode: codeB })
  // The whole fixture runs on one fixed past day through the injected clock, so no row is dated today: other suites count today's prices table-wide.
  const FIXED_NOW = '2026-09-14T05:00:00Z'
  const clock = () => new Date(FIXED_NOW)
  const today = () => '2026-09-14'
  const weigh = (actor: ReturnType<typeof asAccountant>, household_id: string, parcel_id: string, grade_id: string, gross_kg: number, client_id?: string) =>
    new CreateTicket(ticketRepo, clock).execute(actor, { household_id, parcel_id, grade_id, gross_kg, deduction_pct: 0, client_id })
  const ticketsOf = (htxId: string) => prisma.freshLeafTicket.findMany({ where: { htx_profile_id: htxId } })
  const ledgerOf = (htxId: string) => prisma.memberLedgerEntry.findMany({ where: { htx_profile_id: htxId } })

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    ticketRepo = new (require('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository').PrismaFreshLeafTicketRepository)()
    batchRepo = new (require('@/infrastructure/db/processing/PrismaBatchRepository').PrismaBatchRepository)()
    lotRepo = new (require('@/infrastructure/db/processing/PrismaLotFromBatchesRepository').PrismaLotFromBatchesRepository)()
    settlement = new (require('@/infrastructure/db/ledger/PrismaSettlementRepository').PrismaSettlementRepository)()
    CreateTicket = require('@/application/weighing/CreateFreshLeafTicketUseCase').CreateFreshLeafTicketUseCase
    VoidTicket = require('@/application/weighing/VoidFreshLeafTicketUseCase').VoidFreshLeafTicketUseCase
    CreateLot = require('@/application/processing/CreateLotFromBatchesUseCase').CreateLotFromBatchesUseCase
    batches = require('@/application/processing/BatchUseCases')
    settle = require('@/application/ledger/SettlementUseCases')
    settleHousehold = require('@/domain/ledger/settlement').settleHousehold
    inputRepo = new (require('@/infrastructure/db/ledger/PrismaInputRepository').PrismaInputRepository)()
    CreateAdvance = require('@/application/ledger/CreateInputAdvanceUseCase').CreateInputAdvanceUseCase
    CreateJournal = require('@/application/journal/CreateJournalEntryUseCase').CreateJournalEntryUseCase

    const priceDate = new Date(`${today()}T00:00:00Z`)
    const setupHtx = async (code: string, tag: string, phoneStart: string) => {
      const htx = await prisma.htxProfile.create({ data: { name: `HTX ${tag}`, address: 'x', crop_types: [], htx_code: code } })
      const household = (name: string, phone: string) => prisma.household.create({ data: { name, phone: `${phoneStart}${phone}${run.slice(-6)}`, htx_profile_id: htx.id } })
      const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: `Loại 1 ${run}` } })
      await prisma.dailyLeafPrice.create({ data: { htx_profile_id: htx.id, grade_id: grade.id, price_date: priceDate, price_vnd_per_kg: 20000, published_by_id: 'mgr' } })
      return { htx, household, grade }
    }
    const a = await setupHtx(codeA, 'A', '09')
    const b = await setupHtx(codeB, 'B', '08')
    ids.htxA = a.htx.id
    ids.htxB = b.htx.id
    ids.gradeA = a.grade.id
    ids.gradeB = b.grade.id
    ids.hhA1 = (await a.household('Hộ A1', '11')).id
    ids.hhA2 = (await a.household('Hộ A2', '12')).id
    ids.hhB1 = (await b.household('Hộ B1', '21')).id
    const parcel = (code: string, household_id: string) => prisma.parcel.create({ data: { parcel_code: `${code}-${run}`, household_id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    ids.parcelA1 = (await parcel('PA1', ids.hhA1)).id
    ids.parcelA2 = (await parcel('PA2', ids.hhA2)).id
    ids.parcelB1 = (await parcel('PB1', ids.hhB1)).id
    await prisma.inputItem.create({ data: { id: `it-${run}`, htx_profile_id: ids.htxA, name: 'Phân NPK', unit: 'bao', unit_price_vnd: 450000, kind: 'FERTILIZER' } })
    // The other cooperative has one ticket from the start, so every later check of A can see that B did not move.
    await weigh(asManagerB(), ids.hhB1, ids.parcelB1, ids.gradeB, 30)
  })

  afterAll(async () => { await prisma.$disconnect() })

  describe('U03: the same journal entry sent twice from the offline queue', () => {
    const journal = () => new CreateJournal(new (require('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository)(), new (require('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository)(), new (require('@/infrastructure/db/pesticide/PrismaPesticideRepository').PrismaPesticideRepository)())
    const clientId = randomUUID()
    const entry = (submitted_by_id: string) => ({
      parcel_id: ids.parcelA1, entry_date: clock(), activity_type: 'OTHER', performed_by: 'Cán bộ', submitted_by_id, submitted_role: 'OFFICER' as const,
      activities: [{ activity_type: 'OTHER' }], client_id: clientId,
    })
    const rows = (sender: string) => prisma.journalEntry.count({ where: { submitted_by_id: sender, client_id: clientId } })

    it('keeps one row for a replay, hands back the first entry, and keeps the other cooperative untouched', async () => {
      const first = await journal().execute(entry('off-a'), 'OFFICER', undefined, ids.htxA)
      expect(await journal().findExisting({ submitted_by_id: 'off-a', client_id: clientId })).toMatchObject({ id: first.id })
      expect((await journal().execute(entry('off-a'), 'OFFICER', undefined, ids.htxA)).id).toBe(first.id)
      expect(await rows('off-a')).toBe(1)
      expect(await prisma.journalEntry.count({ where: { parcel: { household: { htx_profile_id: ids.htxB } } } })).toBe(0)
    })

    it('two replays racing each other still leave one row, and another sender is a different entry', async () => {
      const raced = randomUUID()
      const send = () => journal().execute({ ...entry('off-a'), client_id: raced }, 'OFFICER', undefined, ids.htxA)
      const both = await Promise.all([send(), send()])
      expect(both[0].id).toBe(both[1].id)
      expect(await prisma.journalEntry.count({ where: { submitted_by_id: 'off-a', client_id: raced } })).toBe(1)
      const other = await journal().execute(entry('off-a-2'), 'OFFICER', undefined, ids.htxA)
      expect(other.id).not.toBe(both[0].id)
      expect(await rows('off-a-2')).toBe(1)
    })
  })

  describe('U04: a weighing retried after a lost answer', () => {
    const retryId = randomUUID()

    it('answers the first ticket to the same user and writes no second ticket and no ledger row', async () => {
      const first = await weigh(asAccountant(), ids.hhA1, ids.parcelA1, ids.gradeA, 12.5, retryId)
      expect(first).toMatchObject({ created: true })
      const again = await weigh(asAccountant(), ids.hhA1, ids.parcelA1, ids.gradeA, 12.5, retryId)
      expect(again).toMatchObject({ created: false })
      expect(again.ticket.id).toBe(first.ticket.id)
      expect(await prisma.freshLeafTicket.count({ where: { created_by_id: 'acc-a', client_id: retryId } })).toBe(1)
      expect(await ledgerOf(ids.htxA)).toHaveLength(0)
    })

    it('two retries racing each other still leave one ticket, and another user with the same client_id is a separate weighing', async () => {
      const racedId = randomUUID()
      const results = await Promise.all([1, 2].map(() => weigh(asAccountant(), ids.hhA1, ids.parcelA1, ids.gradeA, 7.5, racedId)))
      expect(results[0].ticket.id).toBe(results[1].ticket.id)
      expect(results.filter((r) => r.created)).toHaveLength(1)
      expect(await prisma.freshLeafTicket.count({ where: { created_by_id: 'acc-a', client_id: racedId } })).toBe(1)
      const other = await weigh(asAccountant('acc-a-2'), ids.hhA1, ids.parcelA1, ids.gradeA, 7.5, racedId)
      expect(other.created).toBe(true)
      expect(other.ticket.id).not.toBe(results[0].ticket.id)
      expect(await ledgerOf(ids.htxA)).toHaveLength(0)
    })

    it('refuses a parcel of the other cooperative and writes nothing in either', async () => {
      const before = [(await ticketsOf(ids.htxA)).length, (await ticketsOf(ids.htxB)).length]
      await expect(weigh(asManagerB(), ids.hhA1, ids.parcelA1, ids.gradeB, 10)).rejects.toThrow('Không tìm thấy')
      expect([(await ticketsOf(ids.htxA)).length, (await ticketsOf(ids.htxB)).length]).toEqual(before)
    })
  })

  describe('U05: the dry tea of a lot never exceeds what its batch gave', () => {
    let outputId = ''

    it('refuses a lot above the output, and a second lot for tea already drawn, with nothing written', async () => {
      const ticket = (await weigh(asAccountant(), ids.hhA1, ids.parcelA1, ids.gradeA, 100)).ticket
      const batch = await new batches.CreateBatch(batchRepo, clock).execute(asOfficerA(), { processed_on: today() })
      await new batches.AddTickets(batchRepo).execute(asOfficerA(), batch.id, [ticket.id])
      await new batches.SetOutputs(batchRepo).execute(asOfficerA(), batch.id, [{ grade: 'DINH', kg: 20 }])
      const done = await new batches.FinishBatch(batchRepo, clock).execute(asOfficerA(), batch.id, {})
      outputId = done.outputs[0].id
      const drawn = () => prisma.lotBatchSource.aggregate({ where: { output_id: outputId }, _sum: { kg: true } })

      await expect(new CreateLot(lotRepo).execute(asOfficerA(), { grade: 'DINH', sources: [{ output_id: outputId, kg: 20.1 }] })).rejects.toMatchObject({ code: 'STOCK_CHANGED' })
      expect((await drawn())._sum.kg).toBeNull()

      await new CreateLot(lotRepo).execute(asOfficerA(), { grade: 'DINH', sources: [{ output_id: outputId, kg: 20 }] })
      await expect(new CreateLot(lotRepo).execute(asOfficerA(), { grade: 'DINH', sources: [{ output_id: outputId, kg: 0.1 }] })).rejects.toMatchObject({ code: 'STOCK_CHANGED' })
      expect(Number((await drawn())._sum.kg)).toBe(20)
    })

    it('does not let the other cooperative draw from it', async () => {
      const refused = await new CreateLot(lotRepo).execute(asOfficerB(), { grade: 'DINH', sources: [{ output_id: outputId, kg: 1 }] }).then(() => null, (err) => err)
      expect(refused).toMatchObject({ code: 'STOCK_CHANGED' })
      expect(JSON.stringify(refused.details.stock)).not.toContain(outputId)
      expect(await prisma.lot.count({ where: { htx_profile_id: ids.htxB } })).toBe(0)
      expect(await prisma.lotBatchSource.count({ where: { output_id: outputId } })).toBe(1)
    })
  })

  describe('U06: the settlement follows the rule and catches a ticket voided after the draft', () => {
    let periodId = ''
    let voidedId = ''
    let a1Line = ''

    // Household A1: tickets 12.5 + 7.5 + 7.5 + 100 = 127.5 kg at 20 000 = 2 550 000, less one advance of 2 bags at 450 000 = 900 000,
    // so the payable is 1 650 000. Household A2: 40 kg at 20 000 = 800 000 (voided later). Draft total payable: 2 450 000.
    it('shows lines and totals equal to the domain rule, with an advance taken off the leaf money', async () => {
      const advance = await new CreateAdvance(inputRepo, clock).execute(asAccountant(), { household_id: ids.hhA1, item_id: `it-${run}`, quantity: 2 })
      expect(advance.advance.amount_vnd).toBe('900000')
      voidedId = (await weigh(asAccountant(), ids.hhA2, ids.parcelA2, ids.gradeA, 40)).ticket.id
      periodId = (await new settle.CreateSettlementPeriodUseCase(settlement, clock).execute(asAccountant(), { date_from: today(), date_to: today() })).id
      const detail = await new settle.GetSettlementUseCase(settlement).execute(asManagerA(), periodId)
      const stored = await ticketsOf(ids.htxA)
      const line = (household: string) => detail.lines.find((l) => l.household_id === household)!
      const advances = await prisma.inputAdvance.findMany({ where: { htx_profile_id: ids.htxA, status: 'VALID' } })
      const expected = (household: string) => {
        const leaf = stored.filter((t) => t.household_id === household && t.status === 'VALID').reduce((sum, t) => sum + t.amount_vnd, BigInt(0))
        const advancesVnd = advances.filter((a) => a.household_id === household).reduce((sum, a) => sum + a.amount_vnd, BigInt(0))
        return settleHousehold({ leafVnd: leaf, advancesVnd, outstandingVnd: BigInt(0) }).payableVnd.toString()
      }
      expect(line(ids.hhA1)).toMatchObject({ leaf_amount_vnd: '2550000', advances_vnd: '900000', payable_vnd: '1650000' })
      expect(line(ids.hhA2)).toMatchObject({ leaf_amount_vnd: '800000', advances_vnd: '0', payable_vnd: '800000' })
      expect(detail.totals.payable_vnd).toBe('2450000')
      expect(line(ids.hhA1).payable_vnd).toBe(expected(ids.hhA1))
      expect(line(ids.hhA2).payable_vnd).toBe(expected(ids.hhA2))
      expect(detail.totals.households).toBe(2)
      expect(detail.totals.payable_vnd).toBe((BigInt(expected(ids.hhA1)) + BigInt(expected(ids.hhA2))).toString())
      expect(detail.lines.some((l) => l.household_id === ids.hhB1)).toBe(false)
    })

    it('answers PERIOD_CHANGED to the numbers of the draft once a ticket was voided, and writes nothing', async () => {
      const draft = await new settle.GetSettlementUseCase(settlement).execute(asManagerA(), periodId)
      const stale = { household_count: draft.totals.households, payable_total_vnd: draft.totals.payable_vnd }
      await new VoidTicket(ticketRepo, clock).execute(asAccountant(), voidedId, 'Cân nhầm hộ')
      await expect(new settle.CloseSettlementPeriodUseCase(settlement, clock).execute(asManagerA(), periodId, stale)).rejects.toMatchObject({ code: 'PERIOD_CHANGED' })
      expect(await prisma.memberSettlement.count({ where: { period_id: periodId } })).toBe(0)
      expect(await ledgerOf(ids.htxA)).toHaveLength(0)
      expect((await prisma.settlementPeriod.findUniqueOrThrow({ where: { id: periodId } })).status).toBe('DRAFT')
    })

    it('does not let a manager of the other cooperative close it', async () => {
      const fresh = await new settle.GetSettlementUseCase(settlement).execute(asManagerA(), periodId)
      await expect(new settle.CloseSettlementPeriodUseCase(settlement, clock).execute(asManagerB(), periodId, { household_count: fresh.totals.households, payable_total_vnd: fresh.totals.payable_vnd })).rejects.toMatchObject({ name: 'NotFoundError' })
      expect((await prisma.settlementPeriod.findUniqueOrThrow({ where: { id: periodId } })).status).toBe('DRAFT')
    })

    it('closes on the new numbers, then pays a line once and a second payout pays nothing', async () => {
      const fresh = await new settle.GetSettlementUseCase(settlement).execute(asManagerA(), periodId)
      expect(fresh.totals.households).toBe(1)
      expect(fresh.totals.payable_vnd).toBe('1650000')
      const closed = await new settle.CloseSettlementPeriodUseCase(settlement, clock).execute(asManagerA(), periodId, { household_count: fresh.totals.households, payable_total_vnd: fresh.totals.payable_vnd })
      a1Line = closed.lines.find((l) => l.household_id === ids.hhA1)!.id!
      const pay = () => new settle.RecordPayoutUseCase(settlement, clock).execute(asAccountant(), periodId, a1Line, { method: 'TRANSFER', ref: 'FT1' })
      expect(await pay()).toMatchObject({ payable_vnd: '1650000' })
      await expect(pay()).rejects.toMatchObject({ code: 'ALREADY_PAID' })
      expect(await prisma.memberLedgerEntry.count({ where: { htx_profile_id: ids.htxA, entry_type: 'PAYOUT' } })).toBe(1)
      const mine = await prisma.memberLedgerEntry.findMany({ where: { household_id: ids.hhA1 }, orderBy: { amount_vnd: 'asc' } })
      expect(mine.map((e) => [e.entry_type, e.amount_vnd])).toEqual([['PAYOUT', BigInt(-1650000)], ['INPUT_DEBIT', BigInt(-900000)], ['LEAF_CREDIT', BigInt(2550000)]])
      expect(await prisma.freshLeafTicket.count({ where: { htx_profile_id: ids.htxB, settlement_id: { not: null } } })).toBe(0)
    })
  })

  describe('reconciliation of the fixture cooperative', () => {
    it('the kilograms, the money and the stock agree end to end', async () => {
      const valid = (await ticketsOf(ids.htxA)).filter((t) => t.status === 'VALID')
      expect(valid.length).toBeGreaterThan(0)
      const ticketKg = valid.reduce((sum, t) => sum + Math.round(Number(t.net_kg) * 10), 0)
      const ticketVnd = valid.reduce((sum, t) => sum + t.amount_vnd, BigInt(0))

      const lines = await prisma.memberSettlement.findMany({ where: { period: { htx_profile_id: ids.htxA } } })
      expect(lines.reduce((sum, l) => sum + Math.round(Number(l.leaf_net_kg) * 10), 0)).toBe(ticketKg)
      expect(lines.reduce((sum, l) => sum + l.leaf_amount_vnd, BigInt(0))).toBe(ticketVnd)

      const entries = await ledgerOf(ids.htxA)
      expect(entries.filter((e) => e.entry_type === 'LEAF_CREDIT').reduce((sum, e) => sum + e.amount_vnd, BigInt(0))).toBe(ticketVnd)
      const advancesVnd = (await prisma.inputAdvance.findMany({ where: { htx_profile_id: ids.htxA, status: 'VALID' } })).reduce((sum, a) => sum + a.amount_vnd, BigInt(0))
      expect(entries.filter((e) => e.entry_type === 'INPUT_DEBIT').reduce((sum, e) => sum + e.amount_vnd, BigInt(0))).toBe(-advancesVnd)
      expect(lines.reduce((sum, l) => sum + l.advances_vnd, BigInt(0))).toBe(advancesVnd)
      const period = await prisma.settlementPeriod.findFirstOrThrow({ where: { htx_profile_id: ids.htxA } })
      const payableTotal = (await new settle.GetSettlementUseCase(settlement).execute(asManagerA(), period.id)).totals.payable_vnd
      expect(lines.reduce((sum, l) => sum + l.payable_vnd, BigInt(0)).toString()).toBe(payableTotal)
      expect(entries.every((e) => e.settlement_id || e.ticket_id || e.advance_id)).toBe(true)

      const outputs = await prisma.processingBatchOutput.findMany({ where: { batch: { htx_profile_id: ids.htxA } }, include: { lot_sources: true } })
      for (const output of outputs) {
        expect(output.lot_sources.reduce((sum, s) => sum + Math.round(Number(s.kg) * 10), 0)).toBeLessThanOrEqual(Math.round(Number(output.kg) * 10))
      }
      expect(await ledgerOf(ids.htxB)).toHaveLength(0)
    })
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when ANOMALY_TEST_DATABASE_URL is set:
//   ANOMALY_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/anomaly-drilldown-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test works in its own new cooperatives; the rows stay.

export {}

const url = process.env.ANOMALY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('ANOMALY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('anomaly drill-down on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let source: import('@/infrastructure/db/anomaly/PrismaAnomalySource').PrismaAnomalySource
  let useCase: import('@/application/anomaly/AnomalyDrilldownUseCase').AnomalyDrilldownUseCase

  const run = String(Date.now())
  let counter = 0
  let ticketSeq = 0
  // Window of seven Vietnam days and the seven before it.
  const CURRENT = { from: '2026-11-20', to: '2026-11-26' }
  const BASELINE = { from: '2026-11-13', to: '2026-11-19' }

  type Coop = { id: string; householdId: string; parcelId: string; gradeId: string }
  const newCoop = async (): Promise<Coop> => {
    const n = ++counter
    const htx = await prisma.htxProfile.create({ data: { name: `HTX an${n}`, address: 'x', crop_types: [], htx_code: `AN${n}${run.slice(-6)}` } })
    const hh = await prisma.household.create({ data: { name: `Hộ an${n}`, phone: `0${n}${run.slice(-8)}`, htx_profile_id: htx.id } })
    const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: 'Búp', sort_order: 1 } })
    const parcel = await prisma.parcel.create({ data: { parcel_code: `AN-${n}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    return { id: htx.id, householdId: hh.id, parcelId: parcel.id, gradeId: grade.id }
  }

  type TicketSpec = { at: string; voided?: boolean; by?: string; reason?: string }
  const tickets = async (coop: Coop, specs: TicketSpec[]) => {
    const ids: string[] = []
    for (const s of specs) {
      const t = await prisma.freshLeafTicket.create({
        data: {
          htx_profile_id: coop.id, ticket_no: `AN-${run}-${ticketSeq++}`, household_id: coop.householdId, parcel_id: coop.parcelId, grade_id: coop.gradeId,
          weighed_at: new Date(s.at), gross_kg: '10.0', deduction_pct: '0', net_kg: '10.0', price_vnd_per_kg: 9000, amount_vnd: BigInt(90000),
          status: s.voided ? 'VOIDED' : 'VALID', void_reason: s.voided ? s.reason ?? 'Nhập nhầm' : null, created_by_id: s.by ?? 'u1',
        },
      })
      ids.push(t.id)
    }
    return ids
  }
  const valid = (n: number, at = '2026-11-22T03:00:00Z'): TicketSpec[] => Array.from({ length: n }, () => ({ at }))

  type BatchSpec = { on: string; status?: 'OPEN' | 'FINISHED'; band?: boolean; shift?: string; master?: string; grades?: ('DINH' | 'TOM_NON')[] }
  let batchSeq = 0
  const batches = async (coop: Coop, specs: BatchSpec[]) => {
    const ids: string[] = []
    for (const s of specs) {
      const b = await prisma.processingBatch.create({
        data: {
          htx_profile_id: coop.id, batch_code: `AN-B-${run}-${batchSeq++}`, processed_on: new Date(`${s.on}T00:00:00Z`), status: s.status ?? 'FINISHED',
          out_of_band: s.band ?? false, shift: s.shift ?? null, master_name: s.master ?? null, created_by_id: 'u1',
          outputs: { create: (s.grades ?? ['DINH']).map((grade) => ({ grade, kg: '5.0' })) },
        },
      })
      ids.push(b.id)
    }
    return ids
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaAnomalySource } = require('@/infrastructure/db/anomaly/PrismaAnomalySource')
    const { AnomalyDrilldownUseCase } = require('@/application/anomaly/AnomalyDrilldownUseCase')
    source = new PrismaAnomalySource()
    useCase = new AnomalyDrilldownUseCase(source)
  })
  afterAll(async () => { await prisma.$disconnect() })

  type Driver = { dimension: string; value: string | null; current: { numerator: number; denominator: number | null }; baseline: { numerator: number; denominator: number | null } }
  const dim = (drivers: Driver[], name: string) => drivers.filter((d) => d.dimension === name)
  // [value, numerator now, denominator now, numerator before, denominator before]
  const flat = (rows: Driver[]) => rows.map((d) => [d.value, d.current.numerator, d.current.denominator, d.baseline.numerator, d.baseline.denominator])

  it('counts one cooperative only: figures and evidence of A never include rows of B', async () => {
    const a = await newCoop()
    const b = await newCoop()
    const aIds = await tickets(a, [...valid(5), ...Array.from({ length: 3 }, () => ({ at: '2026-11-22T03:00:00Z', by: 'ua' })), { at: '2026-11-21T03:00:00Z', voided: true, by: 'ua' }, { at: '2026-11-22T03:00:00Z', voided: true, by: 'ua', reason: 'Lỗi mạng' }, { at: '2026-11-15T03:00:00Z', voided: true, by: 'ua' }])
    // B is bigger and voids more, in the same windows with the same user ids and reasons.
    await tickets(b, [...valid(30), ...Array.from({ length: 10 }, () => ({ at: '2026-11-21T03:00:00Z', voided: true, by: 'ua' })), ...Array.from({ length: 4 }, () => ({ at: '2026-11-15T03:00:00Z', voided: true, by: 'ua' }))])
    const counts = await source.voidRate(a.id, CURRENT, BASELINE)
    expect(counts.current).toEqual({ numerator: 2, denominator: 10 })
    expect(counts.baseline).toEqual({ numerator: 1, denominator: 1 })
    // A value counts its own denominator too: ua weighed 5 tickets now (2 voided) and 1 before; u1 voided none and is not listed.
    expect(flat(dim(counts.drivers, 'created_by_id'))).toEqual([['ua', 2, 5, 1, 1]])
    // A void reason exists only on voided tickets: it has no denominator of its own.
    expect(flat(dim(counts.drivers, 'void_reason'))).toEqual([['Nhập nhầm', 1, null, 1, null], ['Lỗi mạng', 1, null, 0, null]])
    expect(flat(dim(counts.drivers, 'grade_id'))).toEqual([[a.gradeId, 2, 10, 1, 1]])
    expect(counts.evidenceIds).toHaveLength(2)
    expect(counts.evidenceIds.every((id) => aIds.includes(id))).toBe(true)
    // The other way round.
    const other = await source.voidRate(b.id, CURRENT, BASELINE)
    expect(other.current).toEqual({ numerator: 10, denominator: 40 })
    expect(other.evidenceIds.some((id) => aIds.includes(id))).toBe(false)
  })

  it('keeps at most 50 evidence ids, newest first, and at most 20 values per dimension with the rest as other', async () => {
    const c = await newCoop()
    const many = Array.from({ length: 60 }, (_, i) => ({ at: `2026-11-2${i % 6}T0${i % 9}:00:00Z`, voided: true, by: `w${String(i).padStart(2, '0')}` }))
    await tickets(c, many)
    const counts = await source.voidRate(c.id, CURRENT, BASELINE)
    expect(counts.current).toEqual({ numerator: 60, denominator: 60 })
    expect(counts.evidenceIds).toHaveLength(50)
    const weighers = dim(counts.drivers, 'created_by_id')
    expect(weighers).toHaveLength(21)
    expect(weighers[20]).toEqual({ dimension: 'created_by_id', value: null, current: { numerator: 40, denominator: 40 }, baseline: { numerator: 0, denominator: 0 } })
  })

  it('a valid ticket never counts under a void reason; a blank reason on a voided ticket is "not stated"', async () => {
    const h = await newCoop()
    await tickets(h, [...valid(22), { at: '2026-11-22T03:00:00Z', voided: true, reason: '   ' }])
    const counts = await source.voidRate(h.id, CURRENT, BASELINE)
    expect(counts.current).toEqual({ numerator: 1, denominator: 23 })
    expect(flat(dim(counts.drivers, 'void_reason'))).toEqual([['(không ghi)', 1, null, 0, null]])
  })

  it('19 tickets in the window give insufficient evidence, 20 give a rate', async () => {
    const c = await newCoop()
    await tickets(c, [...valid(18), { at: '2026-11-22T03:00:00Z', voided: true }])
    const caller = { htxProfileId: c.id, packs: ['tea-core'] }
    const few = await useCase.execute(caller, 'ticket.void_rate', CURRENT, 'real')
    expect(few).toMatchObject({ state: 'insufficient_evidence', observed: { numerator: 1, denominator: 19, current_value: null } })
    await tickets(c, valid(1))
    const enough = await useCase.execute(caller, 'ticket.void_rate', CURRENT, 'real')
    expect(enough).toMatchObject({ state: 'ok', data_status: 'real', observed: { numerator: 1, denominator: 20, current_value: 0.05, baseline_value: null, baseline_unavailable_reason: 'baseline_below_minimum_sample' } })
  })

  it('cuts windows at Vietnam midnight and buckets the hour of day by the Vietnam clock', async () => {
    const d = await newCoop()
    await tickets(d, [
      { at: '2026-11-19T16:59:59Z', voided: true, by: 'edge-base' }, // 23:59:59 on 19 Nov in Vietnam: the baseline's last second
      { at: '2026-11-19T17:00:00Z', voided: true, by: 'edge-cur' }, // 00:00 on 20 Nov: the window's first moment, hour 00
      { at: '2026-11-20T16:30:00Z', voided: true, by: 'late' }, // 23:30 on 20 Nov, hour 23
      { at: '2026-11-26T16:59:59Z', voided: true, by: 'last' }, // 23:59:59 on 26 Nov: still in the window
      { at: '2026-11-26T17:00:00Z', voided: true, by: 'after' }, // 00:00 on 27 Nov: outside both windows
    ])
    const counts = await source.voidRate(d.id, CURRENT, BASELINE)
    expect(counts.current).toEqual({ numerator: 3, denominator: 3 })
    expect(counts.baseline).toEqual({ numerator: 1, denominator: 1 })
    expect(flat(dim(counts.drivers, 'hour_of_day'))).toEqual([['23', 2, 2, 1, 1], ['00', 1, 1, 0, 0]])
    // 00:30 local on the 21st (17:30Z on the 20th) is hour 00, not hour 17.
    const e = await newCoop()
    await tickets(e, [{ at: '2026-11-20T17:30:00Z', voided: true }, { at: '2026-11-20T16:30:00Z', voided: true }])
    const edge = Object.fromEntries(dim((await source.voidRate(e.id, CURRENT, BASELINE)).drivers, 'hour_of_day').map((x) => [x.value, x.current.numerator]))
    expect(edge).toEqual({ '00': 1, '23': 1 })
  })

  it('out of band: finished batches of one cooperative, by shift, master and grade, evidence ids of the caller only', async () => {
    const f = await newCoop()
    const g = await newCoop()
    const fIds = await batches(f, [
      { on: '2026-11-21', band: true, shift: 'Ca 1', master: 'Thợ A', grades: ['DINH', 'TOM_NON'] },
      { on: '2026-11-22', band: true, shift: 'Ca 1', master: 'Thợ B' },
      { on: '2026-11-23', shift: 'Ca 2', master: 'Thợ A' },
      { on: '2026-11-24', shift: 'Ca 2', master: 'Thợ A' },
      { on: '2026-11-25', shift: 'Ca 2' },
      { on: '2026-11-25', status: 'OPEN', band: true, shift: 'Ca 3' }, // not finished: in neither count
      { on: '2026-11-19', band: true, shift: 'Ca 1', master: 'Thợ A' }, // the window before
      { on: '2026-11-27', band: true, shift: 'Ca 1' }, // after the window
    ])
    await batches(g, Array.from({ length: 9 }, () => ({ on: '2026-11-22', band: true, shift: 'Ca 1', master: 'Thợ A' })))
    const counts = await source.outOfBandRate(f.id, CURRENT, BASELINE)
    expect(counts.current).toEqual({ numerator: 2, denominator: 5 })
    expect(counts.baseline).toEqual({ numerator: 1, denominator: 1 })
    expect(flat(dim(counts.drivers, 'shift'))).toEqual([['Ca 1', 2, 2, 1, 1]])
    expect(flat(dim(counts.drivers, 'master_name'))).toEqual([['Thợ A', 1, 3, 1, 1], ['Thợ B', 1, 1, 0, 0]])
    // A batch counts once under each grade it made.
    expect(flat(dim(counts.drivers, 'grade'))).toEqual([['DINH', 2, 5, 1, 1], ['TOM_NON', 1, 1, 0, 0]])
    expect(counts.evidenceIds).toHaveLength(2)
    expect(counts.evidenceIds.every((id) => fIds.includes(id))).toBe(true)

    const result = await useCase.execute({ htxProfileId: f.id, packs: ['tea-core'] }, 'batch.out_of_band_rate', CURRENT, 'real')
    expect(result).toMatchObject({ state: 'ok', observed: { numerator: 2, denominator: 5, current_value: 0.4 } })
    const few = await source.outOfBandRate(g.id, { from: '2026-11-23', to: '2026-11-26' }, { from: '2026-11-19', to: '2026-11-22' })
    expect(few.current).toEqual({ numerator: 0, denominator: 0 })
    expect(few.baseline).toEqual({ numerator: 9, denominator: 9 })
  })
})

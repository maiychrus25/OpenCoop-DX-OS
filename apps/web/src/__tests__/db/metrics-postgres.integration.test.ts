/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when METRICS_TEST_DATABASE_URL is set:
//   METRICS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/metrics-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Rows carry run-unique ids; the append-only tables cannot be
// cleaned up, so they stay (nothing else reads them). Refusals are tried inside a transaction that always rolls back.
//
// The dual-run proof of WP16-03 sits here: on one fixture the registry's number and today's board number are both asserted,
// and so is their difference. The fixture is the three branches of the WP16-02 golden fixture on real tables.

export {}

const url = process.env.METRICS_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

maybe('metric registry on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let reader: import('@/application/metrics/MetricReader').MetricReader
  let board: import('@/application/board/DirectorBoardUseCase').DirectorBoardUseCase
  let errors: typeof import('@/domain/errors')
  let catalog: typeof import('@/domain/metrics/catalog')

  const run = String(Date.now())
  // 2026-11-28 10:00 in Vietnam.
  const NOW = new Date('2026-11-28T03:00:00Z')
  const DAY = { from: '2026-11-28', to: '2026-11-28' }
  const at = (iso: string) => new Date(iso)
  const A = { htx: '', hh: {} as Record<'h1' | 'h2' | 'h3' | 'h4' | 'h5', string>, period: `M-QT-${run}`, draft: `M-DR-${run}` }
  const B = { htx: '', hh: '', period: `B-QT-${run}` }
  const caller = (htxProfileId: string, role: 'manager' | 'accountant' | 'officer' = 'manager') => ({ htxProfileId, role })
  const read = (who: ReturnType<typeof caller>, id: string, scope = 'htx', period: { from: string; to: string } | null = DAY) => reader.read(who, id, 1, scope, period, NOW, 'synthetic')
  const countObservations = async () => Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>('SELECT count(*) AS n FROM core.metric_observations'))[0].n)

  // Runs one statement inside a transaction that always rolls back; returns the database's message, or null when it ran.
  class Rollback extends Error {}
  async function attempt(sql: string): Promise<string | null> {
    let outcome: string | null = null
    try {
      await prisma.$transaction(async (tx) => {
        try {
          await tx.$executeRawUnsafe(sql)
        } catch (error) {
          outcome = String(error)
        }
        throw new Rollback('always roll back')
      })
    } catch (error) {
      // An aborted transaction (the statement failed) rolls back by itself and may surface here instead.
      if (!(error instanceof Rollback)) outcome = outcome ?? String(error)
    }
    return outcome
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    errors = require('@/domain/errors')
    catalog = require('@/domain/metrics/catalog')
    const { MetricReader } = require('@/application/metrics/MetricReader')
    const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
    const { DirectorBoardUseCase } = require('@/application/board/DirectorBoardUseCase')
    const { PrismaBoardSource } = require('@/infrastructure/db/board/PrismaBoardSource')
    reader = new MetricReader(new PrismaMetricSource())
    board = new DirectorBoardUseCase(new PrismaBoardSource())

    const htxA = await prisma.htxProfile.create({ data: { name: 'HTX metrics A', address: 'x', crop_types: [], htx_code: `MA${run.slice(-5)}` } })
    const htxB = await prisma.htxProfile.create({ data: { name: 'HTX metrics B', address: 'x', crop_types: [], htx_code: `MB${run.slice(-5)}` } })
    A.htx = htxA.id
    B.htx = htxB.id
    const grade = await prisma.leafGrade.create({ data: { htx_profile_id: A.htx, name: 'Búp 1', sort_order: 1 } })
    const gradeB = await prisma.leafGrade.create({ data: { htx_profile_id: B.htx, name: 'Búp 1', sort_order: 1 } })
    const household = async (htx: string, digit: number, tag: string) => {
      const hh = await prisma.household.create({ data: { name: `Hộ ${tag}`, phone: `0${digit}${run.slice(-8)}`, htx_profile_id: htx } })
      const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${tag}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
      return { id: hh.id, parcel: parcel.id }
    }
    const h = { h1: await household(A.htx, 1, 'M1'), h2: await household(A.htx, 2, 'M2'), h3: await household(A.htx, 3, 'M3'), h4: await household(A.htx, 4, 'M4'), h5: await household(A.htx, 5, 'M5') }
    const hb = await household(B.htx, 0, 'MB')
    A.hh = { h1: h.h1.id, h2: h.h2.id, h3: h.h3.id, h4: h.h4.id, h5: h.h5.id }
    B.hh = hb.id

    // Price 10.000 per kg, no deduction: amount = net kg x 10.000.
    const ticket = (htx: string, hh: { id: string; parcel: string }, gradeId: string, n: string, weighed: string, net: string, amount: number, status: 'VALID' | 'VOIDED' = 'VALID') =>
      prisma.freshLeafTicket.create({ data: { htx_profile_id: htx, ticket_no: `${n}-${run}`, household_id: hh.id, parcel_id: hh.parcel, grade_id: gradeId, weighed_at: at(weighed), gross_kg: net, deduction_pct: '0', net_kg: net, price_vnd_per_kg: 10000, amount_vnd: BigInt(amount), status, created_by_id: 'u1' } })
    await ticket(A.htx, h.h1, grade.id, 'm1', '2026-11-28T02:00:00Z', '30.0', 300000)
    await ticket(A.htx, h.h2, grade.id, 'm2', '2026-11-28T03:00:00Z', '20.0', 200000)
    await ticket(A.htx, h.h3, grade.id, 'm3', '2026-11-28T04:00:00Z', '2.0', 20000)
    await ticket(A.htx, h.h4, grade.id, 'm4', '2026-11-27T17:00:00Z', '10.0', 100000) // 2026-11-28 00:00 VN: the first instant of the day
    await ticket(A.htx, h.h4, grade.id, 'm5', '2026-11-27T16:59:00Z', '5.0', 50000) // 2026-11-27 23:59 VN: the day before, still open
    await ticket(A.htx, h.h1, grade.id, 'm6', '2026-11-28T05:00:00Z', '9.0', 90000, 'VOIDED')
    await ticket(B.htx, hb, gradeB.id, 'b1', '2026-11-28T02:00:00Z', '50.0', 500000)

    const item = await prisma.inputItem.create({ data: { htx_profile_id: A.htx, name: 'Phân', unit: 'bao', unit_price_vnd: 10000, kind: 'FERTILIZER' } })
    const advance = (hh: string, n: number, amount: number) =>
      prisma.inputAdvance.create({ data: { htx_profile_id: A.htx, advance_no: `VT-M-${run}-${n}`, household_id: hh, item_id: item.id, quantity: 1, unit_price_vnd: amount, amount_vnd: BigInt(amount), advanced_on: at('2026-11-20T00:00:00Z'), created_by_id: 'u1' } })
    await advance(h.h3.id, 1, 70000) // above the 20.000 of leaf money of the same household
    await advance(h.h4.id, 2, 30000)

    // The ledger: h1 an old debt, h2 a positive balance, h4 the credit of its closed line (balance minus its unpaid line = 0).
    const entry = (hh: string, entry_type: 'ADJUSTMENT' | 'LEAF_CREDIT', amount: number) =>
      prisma.memberLedgerEntry.create({ data: { htx_profile_id: A.htx, household_id: hh, entry_type, amount_vnd: BigInt(amount), created_by_id: 'u1' } })
    await entry(h.h1.id, 'ADJUSTMENT', -100000)
    await entry(h.h2.id, 'ADJUSTMENT', 80000)
    await entry(h.h4.id, 'LEAF_CREDIT', 400000)

    const closed = await prisma.settlementPeriod.create({ data: { htx_profile_id: A.htx, code: A.period, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-20T00:00:00Z') } })
    await prisma.settlementPeriod.create({ data: { htx_profile_id: A.htx, code: A.draft, date_from: at('2026-11-21T00:00:00Z'), date_to: at('2026-11-22T00:00:00Z'), status: 'DRAFT', created_by_id: 'u1' } })
    const line = (periodId: string, hh: string, payable: number, paid: boolean) => ({ period_id: periodId, household_id: hh, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(payable), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(payable), debt_out_vnd: BigInt(0), paid_at: paid ? at('2026-11-21T00:00:00Z') : null })
    await prisma.memberSettlement.createMany({ data: [line(closed.id, h.h4.id, 400000, false), line(closed.id, h.h5.id, 300000, true)] })
    const closedB = await prisma.settlementPeriod.create({ data: { htx_profile_id: B.htx, code: B.period, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-20T00:00:00Z') } })
    await prisma.memberSettlement.createMany({ data: [line(closedB.id, hb.id, 123000, true)] })
  })

  afterAll(async () => { await prisma.$disconnect() })

  describe('the tables', () => {
    it('seeds the twelve definitions the code catalog names, ten active and two deprecated', async () => {
      // Sorted here, not by the database: the collation of the server decides how dots and underscores order.
      const byId = (x: { metric_id: string }, y: { metric_id: string }) => (x.metric_id < y.metric_id ? -1 : 1)
      const rows = (await prisma.$queryRawUnsafe<{ metric_id: string; version: number; status: string; unit: string }[]>('SELECT metric_id, version, status, unit FROM core.metric_definitions')).sort(byId)
      expect(rows).toEqual(catalog.METRIC_CATALOG.map((m) => ({ metric_id: m.id, version: m.version, status: m.status, unit: m.unit })).sort(byId))
      expect(rows.filter((r) => r.status === 'deprecated').map((r) => r.metric_id)).toEqual(['ai.proposal_reject_rate_legacy', 'payable.board_sum_legacy'])
    })

    it.each([
      ['unit', "UPDATE core.metric_definitions SET unit = 'x' WHERE metric_id = 'leaf.net_kg'"],
      ['formula_ref', "UPDATE core.metric_definitions SET formula_ref = 'x' WHERE metric_id = 'leaf.net_kg'"],
      ['version', "UPDATE core.metric_definitions SET version = 9 WHERE metric_id = 'leaf.net_kg'"],
      ['status together with another column', "UPDATE core.metric_definitions SET status = 'deprecated', unit = 'x' WHERE metric_id = 'leaf.net_kg'"],
      ['status back', "UPDATE core.metric_definitions SET status = 'active' WHERE metric_id = 'payable.board_sum_legacy'"],
      ['min_coverage', "UPDATE core.metric_definitions SET min_coverage = 0.5 WHERE metric_id = 'leaf.net_kg'"],
      ['status back together with an owner change', "UPDATE core.metric_definitions SET status = 'active', owner_role = 'x' WHERE metric_id = 'payable.board_sum_legacy'"],
      ['status to a value outside the list', "UPDATE core.metric_definitions SET status = 'gone' WHERE metric_id = 'leaf.net_kg'"],
    ])('refuses to change %s of a definition', async (_label, sql) => {
      expect(await attempt(sql)).toMatch(/metric_definitions/)
    })

    // WP16-02 7.1: owner and change note may change without a version (the owners are still to be named); an update that changes nothing is harmless.
    it.each([
      ['the owner', "UPDATE core.metric_definitions SET owner_role = 'someone_else' WHERE metric_id = 'leaf.net_kg'"],
      ['the change note', "UPDATE core.metric_definitions SET change_note = 'a better note' WHERE metric_id = 'leaf.net_kg'"],
      ['the owner and the change note together, the status staying as it is', "UPDATE core.metric_definitions SET owner_role = 'x', change_note = 'y', status = 'active' WHERE metric_id = 'leaf.net_kg'"],
      ['nothing', "UPDATE core.metric_definitions SET unit = unit WHERE metric_id = 'leaf.net_kg'"],
      ['the status to itself', "UPDATE core.metric_definitions SET status = 'active' WHERE metric_id = 'leaf.net_kg'"],
      ['the owner while advancing the status', "UPDATE core.metric_definitions SET status = 'deprecated', owner_role = 'x' WHERE metric_id = 'leaf.net_kg'"],
    ])('allows changing %s of a definition (rolled back here)', async (_label, sql) => {
      expect(await attempt(sql)).toBeNull()
    })

    // The owner and change note stay editable, so the change leaves a history (03-audit-triggers.sql). metric_observations is not audited: it cannot change.
    it('writes one audit event naming the table when the owner of a definition changes (rolled back here)', async () => {
      class Done extends Error {}
      const events = (tx: { $queryRawUnsafe: typeof prisma.$queryRawUnsafe }) =>
        tx.$queryRawUnsafe<{ row_id: string; new_data: { owner_role: string }; old_data: { owner_role: string } }[]>(
          "SELECT row_id, new_data, old_data FROM audit.events WHERE table_name = 'metric_definitions' AND op = 'UPDATE' ORDER BY id")
      await expect(prisma.$transaction(async (tx) => {
        const before = (await events(tx)).length
        await tx.$executeRawUnsafe("UPDATE core.metric_definitions SET owner_role = 'audited_owner' WHERE metric_id = 'leaf.net_kg'")
        const after = await events(tx)
        expect(after).toHaveLength(before + 1)
        expect(after[after.length - 1]).toMatchObject({ row_id: 'leaf.net_kg@1', new_data: { owner_role: 'audited_owner' }, old_data: { owner_role: 'purchasing_key_user' } })
        throw new Done('roll back')
      })).rejects.toBeInstanceOf(Done)
    })

    // audit.capture_row() fails closed: only metric_definitions may build its row id from metric_id@version; a table with neither an id column nor that exception is refused.
    it('refuses a write to disease_labels (no id column) with "has no id" and writes no audit row', async () => {
      const outcome = await attempt(`DO $$
        DECLARE n0 bigint; n1 bigint;
        BEGIN
          SELECT count(*) INTO n0 FROM audit.events WHERE table_name = 'disease_labels';
          BEGIN
            INSERT INTO app_tea.disease_labels (code, name_vi, "group", is_target, sort_order) VALUES ('ZZ-${run}', 'Thử', 'OTHER', false, 999);
            RAISE EXCEPTION 'the insert was not refused';
          EXCEPTION WHEN raise_exception THEN
            IF SQLERRM NOT LIKE '%has no id%' THEN RAISE; END IF;
          END;
          SELECT count(*) INTO n1 FROM audit.events WHERE table_name = 'disease_labels';
          IF n1 <> n0 THEN RAISE EXCEPTION 'an audit row was written'; END IF;
          RAISE EXCEPTION 'refused-clean';
        END $$`)
      expect(outcome).toContain('refused-clean')
    })

    it('still uses the id column as the audit row id for a table that has one (a household, rolled back here)', async () => {
      class Done extends Error {}
      const hid = `audit-id-${run}`
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`INSERT INTO core.households (id, name, phone, address, updated_at) VALUES ($1, 'Audit Id', $2, 'x', now())`, hid, `00${run.slice(-9)}`) // eleven digits: the fixture households above have ten (0, a digit, eight of run), so no phone can equal this one under either phone index
        const rows = await tx.$queryRawUnsafe<{ row_id: string }[]>("SELECT row_id FROM audit.events WHERE table_name = 'households' AND op = 'INSERT' AND row_id = $1", hid)
        expect(rows).toHaveLength(1)
        throw new Done('roll back')
      })).rejects.toBeInstanceOf(Done)
    })

    it('lets the status of a definition advance (rolled back here), one step or two, and not back', async () => {
      class Done extends Error {}
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("UPDATE core.metric_definitions SET status = 'deprecated' WHERE metric_id = 'leaf.net_kg'")
        await tx.$executeRawUnsafe("UPDATE core.metric_definitions SET status = 'retired' WHERE metric_id = 'leaf.net_kg'")
        const rows = await tx.$queryRawUnsafe<{ status: string }[]>("SELECT status FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg'")
        expect(rows[0].status).toBe('retired')
        await expect(tx.$executeRawUnsafe("UPDATE core.metric_definitions SET status = 'deprecated' WHERE metric_id = 'leaf.net_kg'")).rejects.toThrow(/forward only/)
        throw new Done('roll back')
      })).rejects.toBeInstanceOf(Done)
      const rows = await prisma.$queryRawUnsafe<{ status: string }[]>("SELECT status FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg'")
      expect(rows[0].status).toBe('active')
    })

    it('refuses DELETE and TRUNCATE on definitions and TRUNCATE on observations (a DELETE of an observation is tried below, on a real row)', async () => {
      expect(await attempt("DELETE FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg'")).toMatch(/append-only/)
      expect(await attempt('TRUNCATE core.metric_definitions CASCADE')).toMatch(/append-only/)
      expect(await attempt('TRUNCATE core.metric_observations')).toMatch(/append-only/)
    })

    it('keeps an observation as it was written: unique key, no UPDATE, no DELETE, a correction is a new row', async () => {
      const key = { htx_profile_id: A.htx, metric_id: 'leaf.net_kg', version: 1, scope_key: 'htx', period_from: at('2026-11-27T17:00:00Z'), period_to: at('2026-11-28T17:00:00Z'), as_of: at('2026-11-28T17:00:00Z') }
      const data = { ...key, published_by: 'scheduler', value: '62.0', state: 'ok', data_status: 'synthetic', source_hash: 'hash-1' }
      const first = await prisma.metricObservation.create({ data })
      await expect(prisma.metricObservation.create({ data })).rejects.toMatchObject({ code: 'P2002' })
      // The same key with another cooperative, scope, or instant is another observation.
      await prisma.metricObservation.create({ data: { ...data, htx_profile_id: B.htx } })
      await prisma.metricObservation.create({ data: { ...data, scope_key: 'period:X' } })
      const correction = await prisma.metricObservation.create({ data: { ...data, as_of: at('2026-11-29T17:00:00Z'), value: '63.0', source_hash: 'hash-2', supersedes_id: first.id } })
      expect(correction.supersedes_id).toBe(first.id)

      expect(await attempt(`UPDATE core.metric_observations SET value = 1 WHERE id = '${first.id}'`)).toMatch(/metric_observations is append-only \(UPDATE refused\)/)
      expect(await attempt(`UPDATE core.metric_observations SET state = 'ok' WHERE id = '${first.id}'`)).toMatch(/UPDATE refused/)
      expect(await attempt(`DELETE FROM core.metric_observations WHERE id = '${first.id}'`)).toMatch(/DELETE refused/)
      expect(await attempt(`DELETE FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg'`)).toMatch(/append-only/)
      expect((await prisma.metricObservation.findUnique({ where: { id: first.id } }))?.value?.toString()).toBe('62')
      // Plain numeric: a fifth decimal is kept, not rounded away.
      const precise = await prisma.metricObservation.create({ data: { ...data, scope_key: 'period:precise', value: '0.12345', numerator: '1', denominator: '8.12345' } })
      expect((await prisma.metricObservation.findUnique({ where: { id: precise.id } }))).toMatchObject({ value: expect.anything() })
      const raw = await prisma.$queryRawUnsafe<{ value: string }[]>(`SELECT value::text AS value FROM core.metric_observations WHERE id = '${precise.id}'`)
      expect(raw[0].value).toBe('0.12345')
    })

    it('refuses a value on a state that has none, a state without its value, a state or data status outside the list and a version nobody defined', async () => {
      const base = { htx_profile_id: A.htx, metric_id: 'leaf.net_kg', version: 1, scope_key: 'htx', period_from: at('2026-11-01T00:00:00Z'), period_to: at('2026-11-02T00:00:00Z'), as_of: at('2026-11-03T00:00:00Z'), published_by: 'scheduler', data_status: 'synthetic', source_hash: 'h' }
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'missing', value: '0' } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'error', value: '0' } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'ok' } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'maybe' } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'ok', value: '1', version: 9 } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'ok', value: '1', period_to: at('2026-10-01T00:00:00Z') } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'ok', value: '1', htx_profile_id: 'no-such-htx' } })).rejects.toThrow()
      await expect(prisma.metricObservation.create({ data: { ...base, state: 'ok', value: '1', data_status: 'official' } })).rejects.toThrow()
      await prisma.metricObservation.create({ data: { ...base, state: 'missing', value: null, period_to: at('2026-11-02T00:00:00Z'), source_hash: 'ok' } })
    })
  })

  describe('the reader beside the director board', () => {
    it('gives the board its numbers (the fixture is what the test says it is)', async () => {
      const b = await board.read(A.htx, NOW, 'manager')
      expect(b.leaf).toEqual({ net_kg: 62, amount_vnd: '620000', tickets: 4, yesterday_net_kg: 5 })
      // closed unpaid 400000 + open leaf 670000 (the 50000 of the day before too) - open advances 100000
      expect(b.payable).toEqual({ unpaid_lines_vnd: '400000', unsettled_leaf_vnd: '670000', unsettled_advances_vnd: '100000', total_vnd: '970000' })
    })

    it('leaf.net_kg, leaf.amount_vnd and payable.closed_unpaid_vnd equal the board numbers', async () => {
      const b = await board.read(A.htx, NOW, 'manager')
      const kg = await read(caller(A.htx), 'leaf.net_kg')
      const vnd = await read(caller(A.htx, 'accountant'), 'leaf.amount_vnd')
      const closed = await read(caller(A.htx), 'payable.closed_unpaid_vnd', 'htx', null)
      expect(kg).toMatchObject({ state: 'ok', value: '62.0', published: false, quality: { rows: 4 } })
      expect(Number(kg.value)).toBe(b.leaf!.net_kg)
      expect(vnd.value).toBe(b.leaf!.amount_vnd)
      expect(closed.value).toBe(b.payable!.unpaid_lines_vnd)
      expect(closed.value).toBe('400000')
    })

    it('counts the day by Vietnam time: 00:00 VN is in, 23:59 VN of the day before is out', async () => {
      const before = await read(caller(A.htx), 'leaf.net_kg', 'htx', { from: '2026-11-27', to: '2026-11-27' })
      expect(before).toMatchObject({ state: 'ok', value: '5.0' })
      const both = await read(caller(A.htx), 'leaf.amount_vnd', 'htx', { from: '2026-11-27', to: '2026-11-28' })
      expect(both.value).toBe('670000') // the voided 90000 is never counted
    })

    it('gives ticket.void_rate with its counts: one voided of five weighed on the day', async () => {
      expect(await read(caller(A.htx), 'ticket.void_rate')).toMatchObject({ state: 'ok', value: '0.2000', numerator: '1', denominator: '5' })
      expect(await read(caller(A.htx), 'ticket.void_rate', 'htx', { from: '2026-10-01', to: '2026-10-02' })).toMatchObject({ state: 'missing', value: null })
    })

    it('payable.open_total_vnd is what a closing would pay, and differs from the board sum by the expected amount, both ways', async () => {
      const b = await board.read(A.htx, NOW, 'manager')
      const open = await read(caller(A.htx, 'accountant'), 'payable.open_total_vnd', 'htx', null)
      // h1 old debt: 300000 - 100000 = 200000 (board 300000, +100000); h2 positive balance: 200000 + 80000 = 280000 (board 200000, -80000);
      // h3 advances above leaf: 20000 - 70000 lifted to 0 (board -50000, -50000); h4 plain: 150000 - 30000 = 120000 (same); closed unpaid 400000.
      expect(open).toMatchObject({ state: 'ok', value: '1000000', published: false })
      expect(b.payable!.total_vnd).toBe('970000')
      expect(BigInt(b.payable!.total_vnd) - BigInt(open.value!)).toBe(BigInt(-30000))
      expect(open.detail).toEqual({ closed_unpaid: '400000', open_leaf: '670000', open_advances: '-100000', carried_balance: '-20000', floor_adjustment: '50000' })
      const parts = Object.values(open.detail as Record<string, string>).reduce((sum, p) => sum + BigInt(p), BigInt(0))
      expect(parts.toString()).toBe(open.value)
      // The board block is untouched by the registry: still its own sum and its own three lines.
      expect(b.payable).toEqual({ unpaid_lines_vnd: '400000', unsettled_leaf_vnd: '670000', unsettled_advances_vnd: '100000', total_vnd: '970000' })
    })

    it('settlement.period_total_vnd reads the stored lines, a draft period is missing', async () => {
      const closed = await read(caller(A.htx, 'accountant'), 'settlement.period_total_vnd', `period:${A.period}`, null)
      expect(closed).toMatchObject({ state: 'ok', value: '700000', detail: { paid: '300000', unpaid: '400000' } })
      expect(await read(caller(A.htx), 'settlement.period_total_vnd', `period:${A.draft}`, null)).toMatchObject({ state: 'missing', value: null })
    })

    it('the reconciliation report marks what each line proves and shows the -30.000 only where the comparison is independent, only with the shadow flag on', async () => {
      const { ReconcileMetricsUseCase } = require('@/application/metrics/ReconcileMetricsUseCase')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const useCase = new ReconcileMetricsUseCase(reader, new PrismaMetricSource(), board, () => NOW)
      const before = process.env.DXOS_METRIC_SHADOW
      try {
        delete process.env.DXOS_METRIC_SHADOW
        expect(await useCase.execute(caller(A.htx, 'accountant'), A.period, 'synthetic')).toBeNull()
        process.env.DXOS_METRIC_SHADOW = '1'
        const report = await useCase.execute(caller(A.htx, 'accountant'), A.period, 'synthetic')
        const by = Object.fromEntries(report.rows.map((r: { metric_id: string }) => [r.metric_id, r]))
        expect(by['payable.open_total_vnd']).toMatchObject({ comparison: 'independent', old_value: '970000', new_value: '1000000', difference: '-30000', state: 'ok', data_status: 'synthetic' })
        expect(by['payable.open_total_vnd'].detail).toEqual({ closed_unpaid: '400000', open_leaf: '670000', open_advances: '-100000', carried_balance: '-20000', floor_adjustment: '50000' })
        // These compare the board's own query with itself: they are shown as the same source, with no difference to read as agreement.
        for (const id of ['leaf.net_kg', 'leaf.amount_vnd', 'payable.closed_unpaid_vnd']) expect(by[id]).toMatchObject({ comparison: 'same_source', difference: null })
        expect(by['leaf.net_kg']).toMatchObject({ old_value: '62.0', new_value: '62.0' })
        expect(by['settlement.period_total_vnd']).toMatchObject({ comparison: 'no_old_figure', old_value: null, new_value: '700000', difference: null })
        await expect(useCase.execute(caller(A.htx, 'accountant'), A.period, 'synthetic', new Date('2026-10-01T00:00:00Z'))).rejects.toMatchObject({ code: 'METRIC_AS_OF_NOT_NOW' })
        await expect(useCase.execute(caller(A.htx, 'officer'), A.period, 'synthetic')).rejects.toBeInstanceOf(errors.ForbiddenError)
        await expect(useCase.execute(caller(B.htx, 'accountant'), A.period, 'synthetic')).rejects.toBeInstanceOf(errors.NotFoundError)
      } finally {
        if (before === undefined) delete process.env.DXOS_METRIC_SHADOW
        else process.env.DXOS_METRIC_SHADOW = before
      }
    })

    it('reads the north star as na', async () => {
      expect(await read(caller(A.htx), 'northstar.settlement_line_ok_rate', 'htx', null)).toMatchObject({ state: 'na', value: null })
    })
  })

  describe('who may read, and whose data', () => {
    it('refuses the officer every money metric and lets the officer read weight', async () => {
      const officer = caller(A.htx, 'officer')
      await expect(read(officer, 'payable.open_total_vnd', 'htx', null)).rejects.toBeInstanceOf(errors.ForbiddenError)
      await expect(read(officer, 'payable.closed_unpaid_vnd', 'htx', null)).rejects.toBeInstanceOf(errors.ForbiddenError)
      await expect(read(officer, 'leaf.amount_vnd')).rejects.toBeInstanceOf(errors.ForbiddenError)
      await expect(read(officer, 'settlement.period_total_vnd', `period:${A.period}`, null)).rejects.toBeInstanceOf(errors.ForbiddenError)
      await expect(read(officer, 'leaf.net_kg')).resolves.toMatchObject({ state: 'ok', value: '62.0' })
    })

    it('shows another cooperative only its own numbers', async () => {
      expect(await read(caller(B.htx), 'leaf.net_kg')).toMatchObject({ value: '50.0', quality: { rows: 1 } })
      expect(await read(caller(B.htx, 'accountant'), 'leaf.amount_vnd')).toMatchObject({ value: '500000' })
      expect(await read(caller(B.htx, 'accountant'), 'payable.closed_unpaid_vnd', 'htx', null)).toMatchObject({ value: '0' })
      // B has one open ticket of 500000, no old debt: nothing of A's 400000, 670000 or 100000 leaks in.
      expect(await read(caller(B.htx, 'accountant'), 'payable.open_total_vnd', 'htx', null)).toMatchObject({ value: '500000' })
    })

    it('finds the period of another cooperative as not found, the same as a period nobody made', async () => {
      await expect(read(caller(A.htx), 'settlement.period_total_vnd', `period:${B.period}`, null)).rejects.toBeInstanceOf(errors.NotFoundError)
      await expect(read(caller(B.htx), 'settlement.period_total_vnd', `period:${A.period}`, null)).rejects.toBeInstanceOf(errors.NotFoundError)
      await expect(read(caller(A.htx), 'settlement.period_total_vnd', 'period:no-such-period', null)).rejects.toBeInstanceOf(errors.NotFoundError)
      expect(await read(caller(B.htx), 'settlement.period_total_vnd', `period:${B.period}`, null)).toMatchObject({ value: '123000' })
    })

    it('treats a household scope as unsupported, so no household id of another cooperative is probed', async () => {
      await expect(read(caller(A.htx), 'payable.open_total_vnd', `household:${B.hh}`, null)).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
    })
  })

  describe('reading never writes', () => {
    it('inserts no observation, however many metrics are read', async () => {
      const before = await countObservations()
      const ids = ['leaf.net_kg', 'leaf.amount_vnd', 'ticket.void_rate', 'payable.closed_unpaid_vnd', 'payable.open_total_vnd', 'northstar.settlement_line_ok_rate']
      for (const id of ids) await read(caller(A.htx), id, 'htx', DAY)
      await read(caller(A.htx), 'settlement.period_total_vnd', `period:${A.period}`, null)
      await expect(read(caller(A.htx), 'payable.board_sum_legacy', 'htx', null)).rejects.toBeInstanceOf(errors.ValidationError)
      expect(await countObservations()).toBe(before)
    })
  })
})

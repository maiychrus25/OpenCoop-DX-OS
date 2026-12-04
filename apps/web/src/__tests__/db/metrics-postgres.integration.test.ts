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

    // The figures below were worked out with the session TimeZone at UTC (the stack's image has no other setting). A pool cannot be switched per
    // connection from here, so the dependency is stated and checked rather than silent: another zone fails here, not as a wrong figure later.
    const zone = await prisma.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW TimeZone')
    expect(['UTC', 'Etc/UTC']).toContain(zone[0].TimeZone)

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
    const ticket = (htx: string, hh: { id: string; parcel: string }, gradeId: string, n: string, weighed: string, net: string, amount: number, status: 'VALID' | 'VOIDED' = 'VALID', settlementId: string | null = null) =>
      prisma.freshLeafTicket.create({ data: { htx_profile_id: htx, ticket_no: `${n}-${run}`, household_id: hh.id, parcel_id: hh.parcel, grade_id: gradeId, weighed_at: at(weighed), gross_kg: net, deduction_pct: '0', net_kg: net, price_vnd_per_kg: 10000, amount_vnd: BigInt(amount), status, created_by_id: 'u1', settlement_id: settlementId } })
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
    // Two VALID tickets inside the period's days, already settled into the line of h5 (so they are not open and no figure of the board moves):
    // the first at 00:00 Vietnam time of the first day, so the boundary of the dual run is on a real row.
    const lineH5 = await prisma.memberSettlement.findFirstOrThrow({ where: { period_id: closed.id, household_id: h.h5.id }, select: { id: true } })
    await ticket(A.htx, h.h5, grade.id, 'p1', '2026-10-31T17:00:00Z', '3.0', 30000, 'VALID', lineH5.id)
    await ticket(A.htx, h.h5, grade.id, 'p2', '2026-11-05T03:00:00Z', '4.0', 40000, 'VALID', lineH5.id)
    const closedB = await prisma.settlementPeriod.create({ data: { htx_profile_id: B.htx, code: B.period, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-20T00:00:00Z') } })
    await prisma.memberSettlement.createMany({ data: [line(closedB.id, hb.id, 123000, true)] })
  })

  afterAll(async () => { await prisma.$disconnect() })

  describe('the tables', () => {
    it('seeds the sixteen definitions the code catalog names, fourteen active and two deprecated (period_closed_on_time_rate and the three agent definitions of Wave 5 S7 came in later migrations)', async () => {
      // Sorted here, not by the database: the collation of the server decides how dots and underscores order.
      const byId = (x: { metric_id: string }, y: { metric_id: string }) => (x.metric_id < y.metric_id ? -1 : 1)
      const rows = (await prisma.$queryRawUnsafe<{ metric_id: string; version: number; status: string; unit: string; window_kind: string; owner_role: string }[]>('SELECT metric_id, version, status, unit, window_kind, owner_role FROM core.metric_definitions')).sort(byId)
      expect(rows).toEqual(catalog.METRIC_CATALOG.map((m) => ({ metric_id: m.id, version: m.version, status: m.status, unit: m.unit, window_kind: m.window, owner_role: m.owner })).sort(byId))
      expect(rows.filter((r) => r.status === 'deprecated').map((r) => r.metric_id)).toEqual(['ai.proposal_reject_rate_legacy', 'payable.board_sum_legacy'])
    })

    // The six mandatory fields of every definition, with the new one's K = 3 recorded in its source (PO decision 2026-12-04, items 8 and 9).
    it('gives period_closed_on_time_rate all the definition fields, with K = 3, and locks its version like any other (QA-PF-41)', async () => {
      const rows = await prisma.$queryRawUnsafe<{ unit: string; window_kind: string; source: { days: number }; owner_role: string; version: number; status: string }[]>(
        "SELECT unit, window_kind, source, owner_role, version, status FROM core.metric_definitions WHERE metric_id = 'period_closed_on_time_rate'")
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ unit: 'ratio', window_kind: 'window', owner_role: 'ba', version: 1, status: 'active' })
      expect(rows[0].source.days).toBe(3)
      expect(await attempt("UPDATE core.metric_definitions SET source = '{\"days\":5}'::jsonb WHERE metric_id = 'period_closed_on_time_rate'")).toMatch(/metric_definitions/)
      expect(await attempt("UPDATE core.metric_definitions SET version = 2 WHERE metric_id = 'period_closed_on_time_rate'")).toMatch(/metric_definitions/)
      expect(await attempt("DELETE FROM core.metric_definitions WHERE metric_id = 'period_closed_on_time_rate'")).toMatch(/append-only/)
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

  describe('the observation writer, the readers of WP16-03 and the dual run on real tables', () => {
    // The period of the fixture ends 2026-11-10 and closed on 2026-11-20 (a late closing for K = 3); the window is exactly its days.
    const PERIOD_DAYS = { from: '2026-11-01', to: '2026-11-10' }
    const publishedFor = (htx: string) => prisma.$queryRawUnsafe<{ metric_id: string; scope_key: string; state: string; value: string | null; data_status: string; htx_profile_id: string; numerator: string | null; denominator: string | null }[]>(
      'SELECT metric_id, scope_key, state, value::text AS value, numerator::text AS numerator, denominator::text AS denominator, data_status, htx_profile_id FROM core.metric_observations WHERE htx_profile_id = $1 AND period_to <= $2 ORDER BY metric_id, scope_key', htx, at('2026-11-20T00:00:01Z'))
    const writer = (now: Date = NOW) => {
      const { RecordMetricObservationsUseCase } = require('@/application/metrics/RecordMetricObservationsUseCase')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const source = new PrismaMetricSource()
      return new RecordMetricObservationsUseCase(reader, source, new PrismaMetricObservationRepository(), () => now)
    }
    // Safe when calls overlap (two writers in one Promise.all): the original value is saved by the first and restored by the last to finish.
    let flagUsers = 0
    let flagBefore: string | undefined
    const withFlag = async <T,>(work: () => Promise<T>) => {
      if (flagUsers === 0) flagBefore = process.env.DXOS_METRIC_SHADOW
      flagUsers += 1
      process.env.DXOS_METRIC_SHADOW = '1'
      try { return await work() } finally {
        flagUsers -= 1
        if (flagUsers === 0) { if (flagBefore === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = flagBefore }
      }
    }

    beforeAll(async () => {
      const code = (await prisma.htxProfile.findUnique({ where: { id: A.htx }, select: { htx_code: true } }))!.htx_code
      // A has an agent switched on, so its approval rate applies; B and C have none, and theirs is na.
      await prisma.$executeRawUnsafe(`INSERT INTO platform.agent_settings (htx_code, agent, enabled) VALUES ($1, 'metrics-test', true) ON CONFLICT DO NOTHING`, code)
      // Four decisions of a person in the 28 days before 2026-11-10 (3 approved, 1 rejected), and four that must not count.
      const proposal = (key: string, status: string, channel: string | null, decidedAt: string | null) => prisma.$executeRawUnsafe(
        `INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at, decided_by, decision_channel, decided_at)
         VALUES ($1, 'metrics-test', 'notification.internal', '{}', 'x', '{}', 'low', $2, $3, now() + interval '30 days', 'u1', $4, $5::timestamptz)`, code, status, `${run}-${key}`, channel, decidedAt)
      await proposal('a1', 'executed', 'web', '2026-11-02T03:00:00Z')
      await proposal('a2', 'executed', 'web', '2026-10-20T03:00:00Z')
      await proposal('a3', 'failed', 'web', '2026-11-09T03:00:00Z')
      await proposal('r1', 'rejected', 'web', '2026-11-05T03:00:00Z')
      await proposal('auto', 'executed', 'autopilot', '2026-11-05T04:00:00Z')
      await proposal('late', 'rejected', 'web', '2026-12-01T03:00:00Z')
      await proposal('old', 'executed', 'web', '2026-10-01T03:00:00Z')
      await prisma.$executeRawUnsafe(`INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at) VALUES ($1, 'metrics-test', 'notification.internal', '{}', 'x', '{}', 'low', 'expired', $2, now())`, code, `${run}-exp`)
      // Another cooperative's decision of the same kind, which must never reach A's rate: filed under B, a real cooperative of this run.
      const codeB = (await prisma.htxProfile.findUnique({ where: { id: B.htx }, select: { htx_code: true } }))!.htx_code
      await prisma.$executeRawUnsafe(
        `INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at, decided_by, decision_channel, decided_at)
         VALUES ($1, 'metrics-test', 'notification.internal', '{}', 'x', '{}', 'low', 'rejected', $2, now() + interval '30 days', 'u1', 'web', $3::timestamptz)`, codeB, `${run}-other`, '2026-11-04T03:00:00Z')
    })

    it('reads the three missing readers on the closed period: 24 hours and one censored line, one of two lines first pass, the late closing', async () => {
      const accountant = caller(A.htx, 'accountant')
      expect(await read(accountant, 'settlement.close_to_paid_hours', `period:${A.period}`, null)).toMatchObject({ state: 'ok', value: '24.0', quality: { paid_lines: 1, censored: 1 } })
      // h4 has leaf and money and is not paid (d); h5 is paid; no voided ticket of h4 or h5 and no adjustment of theirs.
      expect(await read(accountant, 'settlement.line_first_pass_rate', `period:${A.period}`, null)).toMatchObject({ state: 'ok', value: '0.5000', numerator: '1', denominator: '2', detail: { failed_by: { b: 0, c: 0, d: 1 } } })
      expect(await read(accountant, 'period_closed_on_time_rate', 'htx', PERIOD_DAYS)).toMatchObject({ state: 'ok', value: '0.0000', numerator: '0', denominator: '1', detail: { late_closed: 1, days: 3 } })
      // The draft period (ends 2026-11-22) is not closed: missing, not 0.
      expect(await read(accountant, 'settlement.close_to_paid_hours', `period:${A.draft}`, null)).toMatchObject({ state: 'missing', value: null })
      await expect(read(accountant, 'settlement.line_first_pass_rate', `period:${B.period}`, null)).rejects.toBeInstanceOf(errors.NotFoundError)
    })

    it('counts a voided ticket of the household in the period days against first pass, and an adjustment after the closing', async () => {
      // Four households of their own, with no open slip, so no other figure of this fixture moves.
      const code = `FP-QT-${run}`
      const grade = await prisma.leafGrade.findFirst({ where: { htx_profile_id: A.htx } })
      const fresh = await Promise.all([6, 7, 8, 9].map(async (digit) => {
        const household = await prisma.household.create({ data: { name: `Hộ FP${digit}`, phone: `0${digit}${run.slice(-8)}`, htx_profile_id: A.htx } })
        const parcel = await prisma.parcel.create({ data: { parcel_code: `P-FP${digit}-${run}`, household_id: household.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
        return { id: household.id, parcel: parcel.id }
      }))
      const [voided, adjustedAfter, adjustedBefore, clean] = fresh
      const period = await prisma.settlementPeriod.create({ data: { htx_profile_id: A.htx, code, date_from: at('2026-10-01T00:00:00Z'), date_to: at('2026-10-05T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-10-06T00:00:00Z') } })
      await prisma.memberSettlement.createMany({ data: fresh.map((h) => ({ period_id: period.id, household_id: h.id, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(10000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(10000), debt_out_vnd: BigInt(0), paid_at: at('2026-10-07T00:00:00Z') })) })
      // (b) a VOIDED ticket of the household weighed inside the period days; one weighed before the days does not count.
      const voidedTicket = (h: { id: string; parcel: string }, n: string, weighed: string) => prisma.freshLeafTicket.create({ data: { htx_profile_id: A.htx, ticket_no: `fp${n}-${run}`, household_id: h.id, parcel_id: h.parcel, grade_id: grade!.id, weighed_at: at(weighed), gross_kg: '5.0', deduction_pct: '0', net_kg: '5.0', price_vnd_per_kg: 10000, amount_vnd: BigInt(50000), status: 'VOIDED', created_by_id: 'u1' } })
      await voidedTicket(voided, 'a', '2026-10-03T02:00:00Z')
      await voidedTicket(adjustedBefore, 'b', '2026-09-20T02:00:00Z')
      // (c) an ADJUSTMENT after the closing (2026-10-06) counts; one before does not.
      const adjustment = (household_id: string, created: string) => prisma.memberLedgerEntry.create({ data: { htx_profile_id: A.htx, household_id, entry_type: 'ADJUSTMENT', amount_vnd: BigInt(1), created_by_id: 'u1', created_at: at(created) } })
      await adjustment(adjustedAfter.id, '2026-10-10T00:00:00Z')
      await adjustment(adjustedBefore.id, '2026-10-05T00:00:00Z')
      expect(clean.id).toBeTruthy()
      const pass = await read(caller(A.htx, 'accountant'), 'settlement.line_first_pass_rate', `period:${code}`, null)
      expect(pass).toMatchObject({ state: 'ok', value: '0.5000', numerator: '2', denominator: '4', detail: { failed_by: { b: 1, c: 1, d: 0 } } })
    })

    it('reads the approval rate of the cooperative only: 3 of 4 decisions of a person, with autopilot, expired, old, later and another cooperative out', async () => {
      const asOf = at('2026-11-10T16:59:59.999Z')
      expect(await reader.read(caller(A.htx), 'ai.proposal_approval_rate', 1, 'htx', null, asOf, 'synthetic')).toMatchObject({ state: 'ok', value: '0.7500', numerator: '3', denominator: '4' })
      // B has no agent switched on: the rate does not apply (na, no value), whatever decisions are filed under it; and its rejection never reached A's 3 of 4.
      expect(await reader.read(caller(B.htx), 'ai.proposal_approval_rate', 1, 'htx', null, asOf, 'synthetic')).toMatchObject({ state: 'na', value: null })
      await expect(reader.read(caller(A.htx, 'accountant'), 'ai.proposal_approval_rate', 1, 'htx', null, asOf, 'synthetic')).rejects.toBeInstanceOf(errors.ForbiddenError)
    })

    it('appends one row per figure, a second run adds nothing, and the rows are the ones the readers give (QA-PF-41 beside the definitions)', async () => {
      const first = await withFlag<import('@/application/metrics/RecordMetricObservationsUseCase').RecordResult>(() => writer().execute(caller(A.htx), PERIOD_DAYS, 'synthetic', 'manager:u1'))
      // The window is 2026-11-01 to 2026-11-10: its snapshot is stamped 2026-11-11 00:00 VN (= 2026-11-10T17:00Z), and the clock is 18 days later.
      // Counts of this suite rose by 3 (9 to 12, 10 to 13, 8 to 11): the three Wave 5 agent definitions are manager-readable htx figures and the writer stores na and missing rows too.
      expect(first).toMatchObject({ inserted: 12, existing: 0, superseded: [], changed: [], as_of: '2026-11-10T17:00:00.000Z' })
      // Two instants read from the current state are not stored 18 days after their day.
      expect(first.not_stored.map((n) => `${n.metric_id}:${n.reason}`).sort()).toEqual(['payable.closed_unpaid_vnd:too_late', 'payable.open_total_vnd:too_late'])
      const rows = await publishedFor(A.htx)
      const by = (id: string, scope = 'htx') => rows.find((r) => r.metric_id === id && r.scope_key === scope)!
      expect(by('settlement.period_total_vnd', `period:${A.period}`)).toMatchObject({ state: 'ok', value: '700000', data_status: 'synthetic' })
      expect(by('settlement.close_to_paid_hours', `period:${A.period}`)).toMatchObject({ state: 'ok', value: '24.0' })
      expect(by('settlement.line_first_pass_rate', `period:${A.period}`)).toMatchObject({ value: '0.5000', numerator: '1' })
      // Read as of its deadline (2026-11-14 00:00 VN), the period closed on 2026-11-20 was still a draft: late, and so 0 of 1.
      expect(by('period_closed_on_time_rate')).toMatchObject({ value: '0.0000', numerator: '0', denominator: '1' })
      expect(by('leaf.net_kg')).toMatchObject({ state: 'ok', value: '7.0' })
      expect(by('leaf.amount_vnd')).toMatchObject({ state: 'ok', value: '70000' })
      expect(by('payable.closed_unpaid_vnd')).toBeUndefined()
      expect(by('payable.open_total_vnd')).toBeUndefined()
      // The two settled tickets are VALID: none voided of two weighed.
      expect(by('ticket.void_rate')).toMatchObject({ state: 'ok', value: '0.0000', numerator: '0', denominator: '2', data_status: 'synthetic' })
      expect(by('ai.proposal_approval_rate')).toMatchObject({ state: 'ok', value: '0.7500' })
      // The north star is stored as na, with no value.
      expect(by('northstar.settlement_line_ok_rate', `period:${A.period}`)).toMatchObject({ state: 'na', value: null })
      expect(rows.every((r) => r.htx_profile_id === A.htx)).toBe(true)

      const again = await withFlag(() => writer().execute(caller(A.htx), PERIOD_DAYS, 'synthetic', 'manager:u2'))
      expect(again).toMatchObject({ inserted: 0, existing: 12, superseded: [], changed: [] })
      expect((await publishedFor(A.htx)).length).toBe(rows.length)
    })

    it('does not store the on-time rate before its last deadline (not_due), and stores an instant read within a day of its as_of', async () => {
      // The deadline of a period ending 2026-11-10 is 2026-11-14 00:00 VN (= 2026-11-13T17:00Z); one millisecond earlier is too early.
      const early = await withFlag<import('@/application/metrics/RecordMetricObservationsUseCase').RecordResult>(() => writer(new Date('2026-11-13T16:59:59.999Z')).execute(caller(A.htx), PERIOD_DAYS, 'synthetic', 'manager:u1'))
      expect(early.not_stored).toContainEqual({ metric_id: 'period_closed_on_time_rate', scope: 'htx', reason: 'not_due' })
      expect(early.inserted).toBe(0)
    })

    it('supersedes a settlement figure when a line is paid later, and refuses to overwrite a figure that changed under the same key', async () => {
      const { PrismaMetricObservationRepository, metricLockKey } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      // A third cooperative of its own, so that no unpaid line or ticket of it moves a figure of the others.
      const htxC = await prisma.htxProfile.create({ data: { name: 'HTX metrics C', address: 'x', crop_types: [], htx_code: `MC${run.slice(-5)}` } })
      const gradeC = await prisma.leafGrade.create({ data: { htx_profile_id: htxC.id, name: 'Búp 1', sort_order: 1 } })
      const phone = `01${String((Number(run.slice(-8)) + 1) % 100000000).padStart(8, '0')}`
      const hh = await prisma.household.create({ data: { name: 'Hộ MC', phone, htx_profile_id: htxC.id } })
      const parcel = await prisma.parcel.create({ data: { parcel_code: `P-MC-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
      const code = `SU-QT-${run}`
      const period = await prisma.settlementPeriod.create({ data: { htx_profile_id: htxC.id, code, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-11T03:00:00Z') } })
      const settled = await prisma.memberSettlement.create({ data: { period_id: period.id, household_id: hh.id, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(100000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(100000), debt_out_vnd: BigInt(0), paid_at: null } })
      const stored = async (id: string) => prisma.$queryRawUnsafe<{ id: string; supersedes_id: string | null; as_of: Date; state: string; value: string | null }[]>(
        'SELECT id, supersedes_id, as_of, state, value::text AS value FROM core.metric_observations WHERE htx_profile_id = $1 AND metric_id = $2 ORDER BY as_of', htxC.id, id)
      type Result = import('@/application/metrics/RecordMetricObservationsUseCase').RecordResult
      const go = (now: Date) => withFlag<Result>(() => writer(now).execute(caller(htxC.id), PERIOD_DAYS, 'synthetic', 'manager:c1'))

      // 1. The day after the window: the two instants are read within a day of their as_of, and are stored; the rate is not due yet.
      const first = await go(new Date('2026-11-11T05:00:00Z'))
      expect(first).toMatchObject({ inserted: 13, existing: 0, superseded: [], changed: [] })
      expect(first.not_stored).toEqual([{ metric_id: 'period_closed_on_time_rate', scope: 'htx', reason: 'not_due' }])
      expect((await stored('payable.closed_unpaid_vnd'))[0]).toMatchObject({ state: 'ok', value: '100000' })
      expect((await stored('ai.proposal_approval_rate'))[0]).toMatchObject({ state: 'na', value: null })
      expect((await stored('settlement.close_to_paid_hours'))[0]).toMatchObject({ state: 'missing', value: null })

      // 2. Later: the instants are too late and untouched, the rate is due and stored, the rest is as it was.
      const second = await go(NOW)
      expect(second).toMatchObject({ inserted: 1, existing: 11, superseded: [], changed: [] })
      expect(second.not_stored.map((n) => `${n.metric_id}:${n.reason}`).sort()).toEqual(['payable.closed_unpaid_vnd:too_late', 'payable.open_total_vnd:too_late'])
      expect((await stored('period_closed_on_time_rate'))[0]).toMatchObject({ state: 'ok', value: '1.0000' })

      // 3. The line is paid a day after the closing: three settlement figures change and are superseded, none is overwritten. Two runs start
      // together (two connections of the pool) with different clocks, so the unique key cannot hide a fork: the advisory lock lets one supersede
      // and the other find the new row. Whatever the interleaving, each of the 12 figures of each run ends as existing, superseded or changed: 24 outcomes.
      await prisma.memberSettlement.update({ where: { id: settled.id }, data: { paid_at: at('2026-11-12T03:00:00Z') } })
      const LATER = new Date(NOW.getTime() + 60_000)
      const [runA, runB] = await Promise.all([go(NOW), go(LATER)])
      expect(runA.inserted + runB.inserted).toBe(0)
      expect([...runA.changed, ...runB.changed]).toEqual([])
      const superseded = [...runA.superseded, ...runB.superseded]
      expect(superseded.map((x) => x.metric_id).sort()).toEqual(['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'settlement.period_total_vnd'])
      // The locks are per figure, so the runs may split them: the invariant is that the existing counts add to 24 - 3 superseded = 21 (12 figures per run, as the runs above report).
      expect(runA.existing + runB.existing).toBe(21)
      for (const id of ['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'settlement.period_total_vnd']) {
        const current = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
          'SELECT count(*) AS n FROM core.metric_observations o WHERE o.htx_profile_id = $1 AND o.metric_id = $2 AND NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)', htxC.id, id)
        expect(Number(current[0].n)).toBe(1)
        expect(await stored(id)).toHaveLength(2)
      }
      const paid = await stored('settlement.close_to_paid_hours')
      expect(paid).toHaveLength(2)
      expect(paid[0]).toMatchObject({ state: 'missing', value: null })
      expect(paid[1]).toMatchObject({ state: 'ok', value: '24.0', supersedes_id: paid[0].id })
      expect([NOW.toISOString(), LATER.toISOString()]).toContain(paid[1].as_of.toISOString()) // the start time of the run that wrote it
      // The screen of a period reads only the newest row of each figure.
      const forPeriod = await new PrismaMetricObservationRepository().forPeriod(htxC.id, code, at('2026-10-31T17:00:00Z'), at('2026-11-10T17:00:00Z'))
      expect(forPeriod.filter((o: { metric_id: string }) => o.metric_id === 'settlement.close_to_paid_hours')).toMatchObject([{ id: paid[1].id, value: '24.0' }])
      // A run that started before the newest row (clock NOW - 1 h) and read another figure writes nothing on top of it: the line is paid at another
      // time for a moment, so its reading differs (72 h), and the lock finds a newer row (as_of NOW or NOW + 1 min).
      await prisma.memberSettlement.update({ where: { id: settled.id }, data: { paid_at: at('2026-11-14T03:00:00Z') } })
      const stale = await go(new Date(NOW.getTime() - 3_600_000))
      await prisma.memberSettlement.update({ where: { id: settled.id }, data: { paid_at: at('2026-11-12T03:00:00Z') } })
      expect(stale).toMatchObject({ inserted: 0, existing: 12, superseded: [], changed: [] })
      expect(await stored('settlement.close_to_paid_hours')).toHaveLength(2)

      // The lock itself, deterministically: another transaction holds the lock of the period total; a writer must wait for it, then complete.
      const key = metricLockKey(htxC.id, 'settlement.period_total_vnd', 1, `period:${code}`)
      let settledEarly = false
      let pending!: Promise<Result>
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
        pending = go(NOW)
        pending.then(() => { settledEarly = true }, () => { settledEarly = true })
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(settledEarly).toBe(false) // not settled after 300 ms; kept, but by itself it also holds while the writer still reads its figures
        // The proof that it waits ON the lock: from another connection, exactly one advisory lock request is not granted (polled up to about 2 s).
        let waiting = 0
        for (let i = 0; i < 20 && waiting !== 1; i += 1) {
          waiting = Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"))[0].n)
          if (waiting !== 1) await new Promise((resolve) => setTimeout(resolve, 100))
        }
        expect(waiting).toBe(1)
      }, { timeout: 8_000 })
      // The lock is released with the transaction: the writer completes, with the same sources and so nothing new.
      expect(await pending).toMatchObject({ inserted: 0, existing: 12, superseded: [], changed: [] })
      expect(settledEarly).toBe(true)

      // The real lock_timeout: a holder keeps the lock of the period total until the writer has settled. The wait is cut by Postgres after 5 s
      // (SET LOCAL lock_timeout, SQLSTATE 55P03): the repository must turn that into the busy error, not a rejection of the whole run.
      // Expected, by hand: the run reads 12 figures, all already stored with the same sources. The period total cannot take its lock, so it is
      // `not_stored` with reason busy (and not `changed`); the other 11 are `existing`. Nothing is inserted or superseded.
      const totalRows = (await stored('settlement.period_total_vnd')).length
      let busyRun!: Result
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
        const guard = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the writer had not settled after 9 s')), 9_000))
        busyRun = await Promise.race([go(NOW), guard])
      }, { timeout: 15_000, maxWait: 5_000 })
      expect(busyRun).toMatchObject({ inserted: 0, existing: 11, superseded: [] })
      expect(busyRun.changed).toEqual([])
      // Complete, not a filter: a run at NOW also leaves the two instants out as too_late (scope htx, as in step 2), beside the busy figure.
      expect(busyRun.not_stored.map((n) => `${n.metric_id}:${n.scope}:${n.reason}`).sort()).toEqual([
        'payable.closed_unpaid_vnd:htx:too_late', 'payable.open_total_vnd:htx:too_late', `settlement.period_total_vnd:period:${code}:busy`,
      ])
      expect(await stored('settlement.period_total_vnd')).toHaveLength(totalRows)
      // Released: the next run is back to the full count.
      expect(await go(NOW)).toMatchObject({ inserted: 0, existing: 12, superseded: [], changed: [] })

      // Same sources again: nothing is added.
      expect(await go(NOW)).toMatchObject({ inserted: 0, existing: 12, superseded: [], changed: [] })
      expect(await stored('settlement.close_to_paid_hours')).toHaveLength(2)

      // 4. A ticket of the window appears after its figures were stored: the same key now reads other figures. Nothing is written; it is listed.
      await prisma.freshLeafTicket.create({ data: { htx_profile_id: htxC.id, ticket_no: `mc1-${run}`, household_id: hh.id, parcel_id: parcel.id, grade_id: gradeC.id, weighed_at: at('2026-11-05T03:00:00Z'), gross_kg: '5.0', deduction_pct: '0', net_kg: '5.0', price_vnd_per_kg: 10000, amount_vnd: BigInt(50000), status: 'VALID', created_by_id: 'u1', settlement_id: settled.id } })
      const fourth = await go(NOW)
      expect(fourth.inserted).toBe(0)
      expect(fourth.superseded).toEqual([])
      expect(fourth.changed.map((x) => x.metric_id).sort()).toEqual(['leaf.amount_vnd', 'leaf.net_kg', 'ticket.void_rate'])
      for (const x of fourth.changed) expect(x.stored_hash).not.toBe(x.new_hash)
      expect(await stored('leaf.net_kg')).toMatchObject([{ state: 'ok', value: '0.0' }])
    }, 40_000)

    it('keeps two cooperatives apart (QA-PF-35): each writes and finds only its own rows, and a period of the other is not found', async () => {
      const before = (await publishedFor(A.htx)).length
      const forB = await withFlag(() => writer().execute(caller(B.htx), PERIOD_DAYS, 'synthetic', 'manager:b1'))
      expect(forB).toMatchObject({ existing: 0 })
      expect((await publishedFor(A.htx)).length).toBe(before)
      const rowsB = await publishedFor(B.htx)
      expect(rowsB.every((r) => r.htx_profile_id === B.htx)).toBe(true)
      expect(rowsB.find((r) => r.metric_id === 'settlement.period_total_vnd')).toMatchObject({ scope_key: `period:${B.period}`, value: '123000' })
      expect(rowsB.some((r) => r.scope_key === `period:${A.period}`)).toBe(false)
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const repository = new PrismaMetricObservationRepository()
      const from = at('2026-10-31T17:00:00Z')
      const to = at('2026-11-10T17:00:00Z')
      expect((await repository.forPeriod(B.htx, A.period, from, to)).filter((o: { scope_key: string }) => o.scope_key.startsWith('period:'))).toEqual([])
      expect((await repository.forPeriod(A.htx, A.period, from, to)).map((o: { metric_id: string }) => o.metric_id)).toEqual(expect.arrayContaining(['settlement.period_total_vnd', 'leaf.net_kg']))
    })

    it('refuses to write while the flag is off, as everything else', async () => {
      const before = await countObservations()
      expect(await writer().execute(caller(A.htx), PERIOD_DAYS, 'synthetic', 'manager:u1')).toBeNull()
      expect(await countObservations()).toBe(before)
    })

    it('puts the stored observations beside the settlement and report screens in the dual run, and the screens are unchanged by it', async () => {
      const { ReconcileMetricsUseCase } = require('@/application/metrics/ReconcileMetricsUseCase')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const { GetSettlementUseCase } = require('@/application/ledger/SettlementUseCases')
      const { PrismaSettlementRepository } = require('@/infrastructure/db/ledger/PrismaSettlementRepository')
      const { SeasonReportUseCase } = require('@/application/report/SeasonReportUseCase')
      const { PrismaReportSource } = require('@/infrastructure/db/report/PrismaReportSource')
      const { PrismaHpdiSource } = require('@/infrastructure/db/hpdi/PrismaHpdiSource')
      const htxCodeA = (await prisma.htxProfile.findUnique({ where: { id: A.htx }, select: { htx_code: true } }))!.htx_code
      const tenant = { userId: 'u1', role: 'manager', htxCode: 'x', htxProfileId: A.htx }
      const screens = {
        settlementTotalVnd: async (id: string) => (await new GetSettlementUseCase(new PrismaSettlementRepository()).execute(tenant, id)).totals.payable_vnd,
        purchasesTotal: async (from: string, to: string) => {
          const total = (await new SeasonReportUseCase(new PrismaReportSource()).read(A.htx, from, to)).purchases.total
          return { net_kg: total.net_kg.toFixed(1), amount_vnd: total.amount_vnd }
        },
        hpdiApproval: async () => {
          const raw = await new PrismaHpdiSource().load(A.htx, htxCodeA, NOW)
          return { approved: raw.proposalsApproved30d, decided: raw.proposalsDecided30d }
        },
      }
      const boardBefore = await board.read(A.htx, NOW, 'manager')
      const useCase = new ReconcileMetricsUseCase(reader, new PrismaMetricSource(), board, () => NOW, { repository: new PrismaMetricObservationRepository(), screens })
      const report = await withFlag<import('@/application/metrics/ReconcileMetricsUseCase').ReconciliationReport>(() => useCase.execute(caller(A.htx), A.period, 'synthetic'))
      const by = Object.fromEntries(report.stored.map((r) => [r.metric_id, r]))
      // The screen sums the stored lines to 700.000 and the registry stored the same (two aggregations of the same rows, and the report says so).
      expect(by['settlement.period_total_vnd']).toMatchObject({ comparison: 'independent', old_value: '700000', new_value: '700000', difference: '0', state: 'ok' })
      expect(by['settlement.period_total_vnd'].note).toMatch(/cùng các dòng đã lưu/)
      // Two VALID tickets in the days, the first at 00:00 Vietnam time of the first day: 3.0 + 4.0 kg and 30.000 + 40.000 on both sides, as exact text.
      expect(by['leaf.net_kg']).toMatchObject({ comparison: 'independent', old_value: '7.0', new_value: '7.0', difference: '0.0' })
      expect(by['leaf.amount_vnd']).toMatchObject({ comparison: 'independent', old_value: '70000', new_value: '70000', difference: '0' })
      for (const id of ['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'ticket.void_rate', 'period_closed_on_time_rate']) expect(by[id]).toMatchObject({ comparison: 'no_old_figure', old_value: null, difference: null })
      expect(by['settlement.close_to_paid_hours']).toMatchObject({ new_value: '24.0', data_status: 'synthetic', quality: expect.objectContaining({ provisional: true }) })
      expect(by['settlement.close_to_paid_hours'].as_of).toBe('2026-11-20T00:00:00.000Z')
      expect(by['settlement.close_to_paid_hours'].read_at).toEqual(expect.any(String))
      // The approval rate: v1 reads 3 of 4 decisions of a person in 28 days to the end of the period; HPDI reads 30 days to now (2026-11-28),
      // where it counts 2 of 4 (the 2026-12-01 rejection has no upper bound there). Two definitions: a difference, not an error.
      expect(by['ai.proposal_approval_rate']).toMatchObject({ comparison: 'different_window', old_value: '0.5000', new_value: '0.7500', difference: '-0.2500', state: 'ok' })
      expect(by['ai.proposal_approval_rate'].note).toMatch(/30 ngày.*28 ngày/)
      // The report of another cooperative's period is not found, and the Dashboard still gives what it gave before.
      await expect(withFlag(() => useCase.execute(caller(B.htx), A.period, 'synthetic'))).rejects.toBeInstanceOf(errors.NotFoundError)
      expect(await board.read(A.htx, NOW, 'manager')).toEqual(boardBefore)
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

  describe('the writer files data quality issues and traces a supersede (WP17-02, first part)', () => {
    const DAYS = { from: '2026-11-01', to: '2026-11-10' }
    const FIRST_RUN = new Date('2026-11-11T05:00:00Z')
    const co = async (tag: string, offset: number) => {
      const htx = await prisma.htxProfile.create({ data: { name: `HTX dq ${tag}`, address: 'x', crop_types: [], htx_code: `D${tag}${run.slice(-5)}` } })
      const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: 'Búp 1', sort_order: 1 } })
      const phone = `01${String((Number(run.slice(-8)) + offset) % 100000000).padStart(8, '0')}`
      const hh = await prisma.household.create({ data: { name: `Hộ ${tag}`, phone, htx_profile_id: htx.id } })
      const parcel = await prisma.parcel.create({ data: { parcel_code: `P-D${tag}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
      const period = await prisma.settlementPeriod.create({ data: { htx_profile_id: htx.id, code: `DQ-${tag}-${run}`, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-11T03:00:00Z') } })
      const line = await prisma.memberSettlement.create({ data: { period_id: period.id, household_id: hh.id, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(100000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(100000), debt_out_vnd: BigInt(0), paid_at: null } })
      const ticket = (n: string, net: string) => prisma.freshLeafTicket.create({ data: { htx_profile_id: htx.id, ticket_no: `${n}-${tag}-${run}`, household_id: hh.id, parcel_id: parcel.id, grade_id: grade.id, weighed_at: at('2026-11-05T03:00:00Z'), gross_kg: net, deduction_pct: '0', net_kg: net, price_vnd_per_kg: 10000, amount_vnd: BigInt(Number(net) * 10000), status: 'VALID', created_by_id: 'u1' } })
      return { htx: htx.id, line: line.id, ticket }
    }
    const go = async (htx: string, now: Date) => {
      const { RecordMetricObservationsUseCase } = require('@/application/metrics/RecordMetricObservationsUseCase')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const { PrismaDataQualityIssueRepository } = require('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository')
      const source = new PrismaMetricSource()
      const useCase = new RecordMetricObservationsUseCase(reader, source, new PrismaMetricObservationRepository(), () => now, new PrismaDataQualityIssueRepository())
      const before = process.env.DXOS_METRIC_SHADOW
      process.env.DXOS_METRIC_SHADOW = '1'
      try { return await useCase.execute(caller(htx), DAYS, 'synthetic', 'manager:d1') as import('@/application/metrics/RecordMetricObservationsUseCase').RecordResult }
      finally { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before }
    }
    const rowsOf = (htx: string, id: string) => prisma.$queryRawUnsafe<{ id: string; supersedes_id: string | null; whole: string }[]>(
      'SELECT o.id, o.supersedes_id, row_to_json(o)::text AS whole FROM core.metric_observations o WHERE o.htx_profile_id = $1 AND o.metric_id = $2 ORDER BY o.as_of', htx, id)

    it('a superseding row writes one metric.observation.superseded audit event, the first row is byte-identical', async () => {
      const d = await co('S', 2)
      await go(d.htx, FIRST_RUN)
      const metric = 'settlement.close_to_paid_hours'
      const [first] = await rowsOf(d.htx, metric)
      const events = (id: string) => prisma.$queryRaw<{ new_data: { previous_id: string; metric_id: string; old_hash: string; new_hash: string; scope_key: string } }[]>`SELECT new_data FROM audit.events WHERE op = 'metric.observation.superseded' AND row_id = ${id}`
      expect(await events(first.id)).toEqual([])
      await prisma.memberSettlement.update({ where: { id: d.line }, data: { paid_at: at('2026-11-12T03:00:00Z') } })
      const result = await go(d.htx, new Date('2026-11-13T05:00:00Z'))
      expect(result.superseded.map((x) => x.metric_id).sort()).toEqual(['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'settlement.period_total_vnd'])
      const stored = await rowsOf(d.htx, metric)
      expect(stored).toHaveLength(2)
      expect(stored[0].whole).toBe(first.whole)
      const written = await events(stored[1].id)
      expect(written).toHaveLength(1)
      expect(written[0].new_data).toMatchObject({ previous_id: first.id, metric_id: metric, scope_key: `period:DQ-S-${run}` })
      expect(written[0].new_data.old_hash).not.toBe(written[0].new_data.new_hash)
      // Running the same thing again supersedes nothing and writes no further event.
      const again = await go(d.htx, new Date('2026-11-13T06:00:00Z'))
      expect(again.superseded).toEqual([])
      expect(await events(stored[1].id)).toHaveLength(1)
    })

    it('replaying the same window twice files no second issue', async () => {
      const d = await co('R', 3)
      await d.ticket('t1', '30.0')
      await go(d.htx, FIRST_RUN)
      await d.ticket('t2', '5.0') // the figure of the stored key moves: the same key now holds other figures
      const second = await go(d.htx, FIRST_RUN)
      expect(second.changed.map((c) => c.metric_id)).toContain('leaf.net_kg')
      expect(second.issues_filed).toEqual(expect.arrayContaining([{ rule_id: 'DQ-VAL-07', metric_id: 'leaf.net_kg', scope: 'htx' }]))
      const count = async () => Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM core.dq_quarantine_items WHERE htx_profile_id = ${d.htx} AND rule_id = 'DQ-VAL-07'`)[0].n)
      const filed = await count()
      expect(filed).toBe(second.issues_filed.length)
      const third = await go(d.htx, FIRST_RUN)
      expect(third.changed.length).toBe(second.changed.length)
      expect(third.issues_filed).toEqual([])
      expect(await count()).toBe(filed)
      const [item] = await prisma.$queryRaw<{ status: string; source_table: string; exclude_from_kpi: boolean; detail: { stored_hash: string; new_hash: string } }[]>`SELECT status, source_table, exclude_from_kpi, detail FROM core.dq_quarantine_items WHERE htx_profile_id = ${d.htx} AND source_record_id = 'leaf.net_kg@1|htx|2026-10-31T17:00:00.000Z/2026-11-10T17:00:00.000Z'`
      expect(item).toMatchObject({ status: 'OPEN', source_table: 'core.metric_observations', exclude_from_kpi: true })
      expect(item.detail.stored_hash).not.toBe(item.detail.new_hash)
      // The stored figure was not corrected: still one row, with the first figure.
      const rows = await rowsOf(d.htx, 'leaf.net_kg')
      expect(rows).toHaveLength(1)
    })
  })

  describe('the read doors on real tables (WP17-03)', () => {
    const DAY_ONLY = { from: '2026-11-10', to: '2026-11-10' }
    const RUN_AT = new Date('2026-11-11T05:00:00Z')
    const coop = async (tag: string, offset: number) => {
      const htx = await prisma.htxProfile.create({ data: { name: `HTX rd ${tag}`, address: 'x', crop_types: [], htx_code: `R${tag}${run.slice(-5)}` } })
      const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: 'Búp 1', sort_order: 1 } })
      const phone = `01${String((Number(run.slice(-8)) + offset) % 100000000).padStart(8, '0')}`
      const hh = await prisma.household.create({ data: { name: `Hộ ${tag}`, phone, htx_profile_id: htx.id } })
      const parcel = await prisma.parcel.create({ data: { parcel_code: `P-R${tag}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
      const code = `RD-${tag}-${run}`
      const period = await prisma.settlementPeriod.create({ data: { htx_profile_id: htx.id, code, date_from: at('2026-11-01T00:00:00Z'), date_to: at('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-11-11T03:00:00Z') } })
      const line = await prisma.memberSettlement.create({ data: { period_id: period.id, household_id: hh.id, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(100000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(100000), debt_out_vnd: BigInt(0), paid_at: null } })
      // Weighed inside the day the writer runs over (2026-11-10 in Vietnam: [11-09 17:00Z, 11-10 17:00Z)), or the figure would read 0.
      const ticket = (n: string, net: string) => prisma.freshLeafTicket.create({ data: { htx_profile_id: htx.id, ticket_no: `${n}-${tag}-${run}`, household_id: hh.id, parcel_id: parcel.id, grade_id: grade.id, weighed_at: at('2026-11-10T03:00:00Z'), gross_kg: net, deduction_pct: '0', net_kg: net, price_vnd_per_kg: 10000, amount_vnd: BigInt(Number(net) * 10000), status: 'VALID', created_by_id: 'u1' } })
      return { htx: htx.id, hh: hh.id, code: htx.htx_code, period: code, line: line.id, ticket }
    }
    const write = async (htx: string, now: Date, day = DAY_ONLY) => {
      const { RecordMetricObservationsUseCase } = require('@/application/metrics/RecordMetricObservationsUseCase')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const { PrismaDataQualityIssueRepository } = require('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository')
      const source = new PrismaMetricSource()
      const useCase = new RecordMetricObservationsUseCase(reader, source, new PrismaMetricObservationRepository(), () => now, new PrismaDataQualityIssueRepository())
      const before = process.env.DXOS_METRIC_SHADOW
      process.env.DXOS_METRIC_SHADOW = '1'
      try { return await useCase.execute(caller(htx), day, 'synthetic', 'manager:r1') as import('@/application/metrics/RecordMetricObservationsUseCase').RecordResult }
      finally { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before }
    }
    const doors = (now: Date = RUN_AT) => {
      const { ReadMetricFigureUseCase } = require('@/application/metrics/ReadMetricFigureUseCase')
      const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
      const { PrismaDataQualityIssueRepository } = require('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository')
      return new ReadMetricFigureUseCase(new PrismaMetricObservationRepository(), new PrismaDataQualityIssueRepository(), () => now) as import('@/application/metrics/ReadMetricFigureUseCase').ReadMetricFigureUseCase
    }
    const HTX_SCOPE = (metric_id: string) => ({ metric_id, version: 1, scope: 'htx' })

    it("both read doors find another cooperative's figure as absent and never return its rows", async () => {
      const x = await coop('X', 4)
      const y = await coop('Y', 5)
      await x.ticket('x1', '30.0')
      await write(x.htx, RUN_AT)
      const mine = await doors().one(caller(x.htx), HTX_SCOPE('leaf.net_kg'), 'manager')
      expect(mine).toMatchObject({ published: true, value: '30.0' })
      // The other cooperative's own scope is missing (never X's value); X's period is 404 for Y; the list never holds X's figure.
      const theirs = await doors().one(caller(y.htx), HTX_SCOPE('leaf.net_kg'), 'manager')
      expect(theirs).toMatchObject({ published: false, value: null, state: 'missing', observation_id: null })
      await expect(doors().one(caller(y.htx), { metric_id: 'settlement.period_total_vnd', version: 1, scope: `period:${x.period}` }, 'manager')).rejects.toBeInstanceOf(errors.NotFoundError)
      await expect(doors().one(caller(y.htx), { metric_id: 'settlement.period_total_vnd', version: 1, scope: `period:${x.period}` }, 'agent')).rejects.toBeInstanceOf(errors.ForbiddenError)
      const list = await doors().list(caller(y.htx))
      expect(list.every((f) => f.observation_id === null || f.observation_id !== mine.observation_id)).toBe(true)
      expect(JSON.stringify(list)).not.toContain(x.htx)
    })

    it('on one fixture the manager door and the agent door return the same figure and badge (the lineage differs only in published_by)', async () => {
      const x = await coop('U', 6)
      await prisma.$executeRawUnsafe(`INSERT INTO platform.agent_settings (htx_code, agent, enabled) VALUES ($1, 'metrics-test', true) ON CONFLICT DO NOTHING`, x.code)
      await write(x.htx, RUN_AT)
      const q = HTX_SCOPE('ai.proposal_approval_rate')
      const manager = await doors().one(caller(x.htx), q, 'manager')
      const agent = await doors().one(caller(x.htx), q, 'agent')
      expect(manager.published).toBe(true)
      const { lineage: ml, ...mRest } = manager
      const { lineage: al, ...aRest } = agent
      expect(aRest).toEqual(mRest)
      expect(ml!.published_by).toBe('manager:r1')
      expect(al!.published_by).toBe('manager')
      expect({ ...al, published_by: null }).toEqual({ ...ml, published_by: null })
    })

    it('replay: the writer run twice, the source changed, then the badge still reads the first snapshot\'s value and source_hash; a settlement figure shows the superseding row with a chain of 2', async () => {
      const x = await coop('P', 7)
      await x.ticket('p1', '30.0')
      await write(x.htx, RUN_AT)
      const first = await doors().one(caller(x.htx), HTX_SCOPE('leaf.net_kg'), 'manager')
      expect(first).toMatchObject({ value: '30.0', published: true })
      expect(first.badge).toMatchObject({ quality_status: 'ok', open_issues: [] })
      await x.ticket('p2', '5.0')
      const second = await write(x.htx, RUN_AT)
      expect(second.changed.map((c) => c.metric_id)).toContain('leaf.net_kg')
      const again = await doors().one(caller(x.htx), HTX_SCOPE('leaf.net_kg'), 'manager')
      expect(again).toMatchObject({ value: '30.0', observation_id: first.observation_id })
      expect(again.lineage!.source_hash).toBe(first.lineage!.source_hash)
      expect(again.badge.level).toBe('bad')
      expect(again.badge.open_issues).toMatchObject([{ rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' }])
      // The settlement figure: paid later, so the newest row supersedes the first and the chain holds both.
      await prisma.memberSettlement.update({ where: { id: x.line }, data: { paid_at: at('2026-11-12T03:00:00Z') } })
      await write(x.htx, new Date('2026-11-13T05:00:00Z'))
      const paid = await doors(new Date('2026-11-13T06:00:00Z')).one(caller(x.htx), { metric_id: 'settlement.close_to_paid_hours', version: 1, scope: `period:${x.period}` }, 'manager')
      expect(paid).toMatchObject({ state: 'ok', value: '24.0', published: true })
      expect(paid.lineage!.chain).toHaveLength(2)
      expect(paid.lineage!.chain[0].id).toBe(paid.observation_id)
    })
    it('the list takes the newest period, not the one re-read last: an older period superseded later does not win', async () => {
      const x = await coop('O', 8)
      const oldCode = `RD-OLD-${run}`
      const oldPeriod = await prisma.settlementPeriod.create({ data: { htx_profile_id: x.htx, code: oldCode, date_from: at('2026-10-01T00:00:00Z'), date_to: at('2026-10-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'u1', closed_at: at('2026-10-11T03:00:00Z') } })
      const oldLine = await prisma.memberSettlement.create({ data: { period_id: oldPeriod.id, household_id: x.hh, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(50000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(50000), debt_out_vnd: BigInt(0), paid_at: null } })
      const OLD_DAY = { from: '2026-10-10', to: '2026-10-10' }
      await write(x.htx, new Date('2026-10-12T05:00:00Z'), OLD_DAY)
      await write(x.htx, RUN_AT)
      // The old period's line is paid late: its figures get a superseding row stamped with this much later read time.
      await prisma.memberSettlement.update({ where: { id: oldLine.id }, data: { paid_at: at('2026-10-12T03:00:00Z') } })
      const late = await write(x.htx, new Date('2026-11-14T05:00:00Z'), OLD_DAY)
      expect(late.superseded.map((n) => n.metric_id)).toContain('settlement.period_total_vnd')
      const total = (await doors(new Date('2026-11-14T06:00:00Z')).list(caller(x.htx))).find((f) => f.metric_id === 'settlement.period_total_vnd')!
      expect(total.scope).toBe(`period:${x.period}`)
      // The older period still reads as itself, with its chain of two.
      const old = await doors(new Date('2026-11-14T06:00:00Z')).one(caller(x.htx), { metric_id: 'settlement.period_total_vnd', version: 1, scope: `period:${oldCode}` }, 'manager')
      expect(old.lineage!.chain).toHaveLength(2)
    })

    it('a source failure that stored no row flags the figure of its cooperative only, found by the prefix of its record id', async () => {
      const { PrismaDataQualityIssueRepository } = require('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository')
      const { metricRecordId } = require('@/domain/metrics/quality')
      const x = await coop('F', 9)
      const y = await coop('G', 10)
      const issues = new PrismaDataQualityIssueRepository()
      const day = [new Date('2026-11-09T17:00:00Z'), new Date('2026-11-10T17:00:00Z')]
      await issues.file({ htx_profile_id: x.htx, rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER', owner_role: 'manager', source_table: 'core.metric_observations', source_record_id: metricRecordId('leaf.net_kg', 1, 'htx', day[0], day[1]), data_status: 'synthetic', detail: null })
      const seen = await doors().one(caller(x.htx), HTX_SCOPE('leaf.net_kg'), 'manager')
      expect(seen).toMatchObject({ published: false, state: 'missing' })
      expect(seen.badge).toMatchObject({ level: 'bad', open_issues: [{ rule_id: 'DQ-VAL-06' }] })
      expect((await doors().one(caller(y.htx), HTX_SCOPE('leaf.net_kg'), 'manager')).badge.open_issues).toEqual([])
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

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP16-04, the database half of the metric registry contract (Wave 5, lane 2, S1). Runs against a throwaway Postgres with every
// migration applied, and only when METRICS_TEST_DATABASE_URL is set (scripts/db-integration.sh exports it and runs the whole directory):
//   METRICS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/metric-contract-postgres.integration.test.ts
// C1 the columns a definition names exist, C4 a value keeps its scale, C7 an undefined version is refused and versions never replace
// one another, C8 the Wave 4 `forPeriod` statement and the legacy definitions. Rows carry run-unique ids; the append-only tables cannot
// be cleaned up, so they stay (nothing else reads them). Refusals are tried inside a transaction that always rolls back.

export {}

const url = process.env.METRICS_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

maybe('metric registry contract on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repository: import('@/infrastructure/db/metrics/PrismaMetricObservationRepository').PrismaMetricObservationRepository
  let catalog: typeof import('@/domain/metrics/catalog')
  type Row = import('@/domain/metrics/ports/MetricObservationRepository').NewMetricObservation

  const run = String(Date.now())
  const at = (iso: string) => new Date(iso)
  let htx = ''

  // A figure as the writer would send it; the scope is passed by the caller, so a figure is named in one place.
  const row = (metricId: string, scope: string, value: string | null, over: Partial<Row> = {}): Row => ({
    htx_profile_id: htx, metric_id: metricId, version: 1, scope_key: scope,
    period_from: at('2026-10-31T17:00:00Z'), period_to: at('2026-11-10T17:00:00Z'), as_of: at('2026-11-10T17:00:00Z'), published_by: 'scheduler',
    value, numerator: null, denominator: null, state: value === null ? 'missing' : 'ok', data_status: 'synthetic',
    detail: null, quality: {}, source_ref: {}, source_hash: `h-${run}-${metricId}-${value}`, supersedes_id: null, ...over,
  })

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
      if (!(error instanceof Rollback)) outcome = outcome ?? String(error)
    }
    return outcome
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    catalog = require('@/domain/metrics/catalog')
    const { PrismaMetricObservationRepository } = require('@/infrastructure/db/metrics/PrismaMetricObservationRepository')
    repository = new PrismaMetricObservationRepository()
    htx = (await prisma.htxProfile.create({ data: { name: 'HTX metric contract', address: 'x', crop_types: [], htx_code: `MC${run.slice(-5)}` } })).id
  })

  afterAll(async () => { await prisma.$disconnect() })

  describe('C1: the source of a definition names real tables and columns, of one pack', () => {
    type Definition = { metric_id: string; version: number; status: string; source: { table?: string; tables?: string[]; columns?: string[] } }
    const tablesOf = (d: Definition) => [...(d.source.table ? [d.source.table] : []), ...(d.source.tables ?? [])]
    const split = (qualified: string) => { const [schema, name] = qualified.split('.'); return { schema, name } }
    let definitions: Definition[]
    beforeAll(async () => { definitions = await prisma.$queryRawUnsafe<Definition[]>('SELECT metric_id, version, status, source FROM core.metric_definitions') })

    // The ids whose pack is platform: this set must match the `PACK` table of metric-contract.test.ts. A new ai.* metric on tea tables fails until pinned.
    const PLATFORM_IDS = ['ai.proposal_approval_rate', 'ai.execution_success_rate', 'ai.cost_per_outcome']
    it('every active definition names at least one table, all of the same schema, and that schema is the pack the catalog pins', () => {
      for (const d of definitions.filter((x) => x.status === 'active')) {
        const schemas = new Set(tablesOf(d).map((t) => split(t).schema))
        expect({ id: d.metric_id, schemas: Array.from(schemas) }).toEqual({ id: d.metric_id, schemas: [PLATFORM_IDS.includes(d.metric_id) ? 'platform' : 'app_tea'] })
      }
    })

    it('every table a definition names exists, and every column it names exists in that table (information_schema)', async () => {
      for (const d of definitions) {
        for (const t of tablesOf(d)) {
          const { schema, name } = split(t)
          const found = await prisma.$queryRawUnsafe<{ n: bigint }[]>('SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2', schema, name)
          expect({ id: d.metric_id, table: t, found: Number(found[0].n) }).toEqual({ id: d.metric_id, table: t, found: 1 })
        }
        if (d.source.table && d.source.columns) {
          const { schema, name } = split(d.source.table)
          const have = (await prisma.$queryRawUnsafe<{ column_name: string }[]>('SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', schema, name)).map((c) => c.column_name)
          expect({ id: d.metric_id, missing: d.source.columns.filter((c) => !have.includes(c)) }).toEqual({ id: d.metric_id, missing: [] })
        }
      }
    })

    it('the catalog and the database name the same schema for the tables they both write down', () => {
      for (const m of catalog.METRIC_CATALOG.filter((x) => x.status === 'active')) {
        const d = definitions.find((x) => x.metric_id === m.id && x.version === m.version)!
        for (const schema of Array.from(new Set(m.source.match(/\b(app_tea|platform)\.[a-z_]+/g)?.map((s) => s.split('.')[0])))) {
          expect(tablesOf(d).map((t) => split(t).schema)).toContain(schema)
        }
      }
    })
  })

  describe('C4: a value keeps the scale it was written with', () => {
    // Stored as unbounded numeric and read back as text: 7.0 stays 7.0, a whole-dong sum stays an integer, a ratio keeps four decimals.
    it.each([
      ['kg to one decimal', 'leaf.net_kg', '7.0'],
      ['VND as a whole number', 'payable.open_total_vnd', '1875000'],
      ['a ratio to four decimals', 'ticket.void_rate', '0.1429'],
      ['a ratio of zero', 'settlement.line_first_pass_rate', '0.0000'],
      ['a ratio of one', 'ai.proposal_approval_rate', '1.0000'],
      ['hours to one decimal', 'settlement.close_to_paid_hours', '15.0'],
      ['a negative hour', 'settlement.close_to_paid_hours', '-1.5'],
      ['USD to four decimals', 'ai.cost_per_outcome', '0.6667'],
      ['USD with a zero fraction', 'ai.cost_per_outcome', '12.0000'],
    ])('%s', async (_label, metricId, value) => {
      const scope = `c4:${value}`
      const added = await repository.append(row(metricId, scope, value))
      expect(added.added).toBe(true)
      const stored = await prisma.$queryRawUnsafe<{ value: string }[]>('SELECT value::text AS value FROM core.metric_observations WHERE htx_profile_id = $1 AND metric_id = $2 AND scope_key = $3', htx, metricId, scope)
      expect(stored.map((s) => s.value)).toEqual([value])
    })

    it('the Wave 4 read statement returns the same text, scale included', async () => {
      const code = `C4-${run}`
      const scope = `period:${code}`
      await repository.append(row('settlement.period_total_vnd', scope, '1800000', { period_from: at('2026-11-16T03:00:00Z'), period_to: at('2026-11-16T03:00:00Z'), as_of: at('2026-11-16T03:00:00Z') }))
      const read = await repository.forPeriod(htx, code, at('2026-10-31T17:00:00Z'), at('2026-11-10T17:00:00Z'))
      expect(read.filter((o) => o.scope_key === scope).map((o) => o.value)).toEqual(['1800000'])
    })
  })

  describe('C3: the spelling of kg and VND through the real source', () => {
    it('kg keeps one decimal and VND is a whole-dong string, from real tickets summed by the real source', async () => {
      const { MetricReader } = require('@/application/metrics/MetricReader')
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx, name: 'Búp 1', sort_order: 1 } })
      const hh = await prisma.household.create({ data: { name: 'Hộ C3', phone: `0${run.slice(-9)}`, htx_profile_id: htx } })
      const parcel = await prisma.parcel.create({ data: { parcel_code: `P-C3-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
      const ticket = (n: string, net: string, amount: number) => prisma.freshLeafTicket.create({ data: { htx_profile_id: htx, ticket_no: `${n}-${run}`, household_id: hh.id, parcel_id: parcel.id, grade_id: grade.id, weighed_at: at('2026-12-20T03:00:00Z'), gross_kg: net, deduction_pct: '0', net_kg: net, price_vnd_per_kg: 1, amount_vnd: BigInt(amount), status: 'VALID', created_by_id: 'u1' } })
      await ticket('c3a', '7.0', 70000)
      await ticket('c3b', '3.0', 1805000)
      const reader = new MetricReader(new PrismaMetricSource())
      const day = { from: '2026-12-20', to: '2026-12-20' }
      const kg = await reader.read({ htxProfileId: htx, role: 'manager' }, 'leaf.net_kg', 1, 'htx', day, at('2026-12-20T17:00:00Z'), 'synthetic')
      const vnd = await reader.read({ htxProfileId: htx, role: 'manager' }, 'leaf.amount_vnd', 1, 'htx', day, at('2026-12-20T17:00:00Z'), 'synthetic')
      expect(kg.value).toBe('10.0') // 7.0 + 3.0: the trailing zero is spelled
      expect(vnd.value).toBe('1875000')
    })
  })

  describe('C7: the method version is locked in the table', () => {
    it('an observation for a version nobody defined is refused (the foreign key) and nothing is written', async () => {
      const count = async () => Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>('SELECT count(*) AS n FROM core.metric_observations WHERE htx_profile_id = $1', htx))[0].n)
      const before = await count()
      await expect(repository.append(row('leaf.net_kg', 'c7:undefined', '1.0', { version: 2 }))).rejects.toThrow(/23503|foreign key/i)
      expect(await count()).toBe(before)
    })

    it('a v2 row sits beside a v1 row under its own key, and the v1 row is left as it was (rolled back here)', async () => {
      class Done extends Error {}
      const scope = `c7:both-${run}`
      await expect(prisma.$transaction(async (tx) => {
        // Raw inserts, not the writer: a real v2 definition cannot be removed afterwards (the table is append-only) and would break the catalog
        // equality of metrics-postgres, so no test covers the writer's version filter today (a v2 write never supersedes a v1 row): it is the `o.version = ...` condition in
        // PrismaMetricObservationRepository.ts (the newest-row query of `superseding`, line 53), and metrics-postgres has no v2 row.
        // A second definition is an INSERT (a definition never changes); the guard refuses only UPDATE and DELETE.
        await tx.$executeRawUnsafe(`INSERT INTO core.metric_definitions (metric_id, version, status, unit, window_kind, aggregation, formula_ref, source, owner_role, min_coverage, applicability, change_note, valid_from)
          SELECT metric_id, 2, 'active', unit, window_kind, aggregation, formula_ref, source, owner_role, min_coverage, applicability, 'contract test', valid_from FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg' AND version = 1`)
        const insert = (version: number, value: string) => tx.$queryRawUnsafe<{ id: string }[]>(
          `INSERT INTO core.metric_observations (id, htx_profile_id, metric_id, version, scope_key, period_from, period_to, as_of, published_by, value, state, data_status, source_hash)
           VALUES (gen_random_uuid()::text, $1, 'leaf.net_kg', $2, $3, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z', 'scheduler', $4::numeric, 'ok', 'synthetic', $5) RETURNING id`,
          htx, version, scope, value, `h-${version}-${run}`)
        const v1 = (await insert(1, '10.0'))[0].id
        const v2 = (await insert(2, '12.0'))[0].id
        const rows = await tx.$queryRawUnsafe<{ id: string; version: number; value: string; supersedes_id: string | null }[]>(
          'SELECT id, version, value::text AS value, supersedes_id FROM core.metric_observations WHERE htx_profile_id = $1 AND scope_key = $2 ORDER BY version', htx, scope)
        expect(rows).toEqual([{ id: v1, version: 1, value: '10.0', supersedes_id: null }, { id: v2, version: 2, value: '12.0', supersedes_id: null }])
        throw new Done('roll back')
      })).rejects.toBeInstanceOf(Done)
      expect(Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("SELECT count(*) AS n FROM core.metric_definitions WHERE metric_id = 'leaf.net_kg' AND version = 2"))[0].n)).toBe(0)
    })
  })

  describe('C8: old readers keep working', () => {
    const code = `C8-${run}`
    const scope = `period:${code}`
    const FROM = at('2026-10-31T17:00:00Z')
    const TO = at('2026-11-10T17:00:00Z')
    const CLOSED = at('2026-11-10T03:00:00Z')
    const periodRow = (value: string, over: Partial<Row> = {}) => row('settlement.line_first_pass_rate', scope, value, { period_from: CLOSED, period_to: CLOSED, as_of: CLOSED, ...over })
    const shape = (o: { metric_id: string; version: number; scope_key: string }) => `${o.metric_id}@${o.version} ${o.scope_key}`

    it('the Wave 4 forPeriod statement returns the same rows (the same figures) before and after a superseding row, with only the new value and id in place', async () => {
      // The three branches of the statement: a period figure, a window figure of the htx, and the approval rate stamped at the window's end.
      await repository.append(periodRow('0.2500'))
      await repository.append(row('leaf.net_kg', 'htx', '62.0'))
      await repository.append(row('ai.proposal_approval_rate', 'htx', '0.6667', { period_from: at('2026-10-13T17:00:00Z'), period_to: TO, as_of: TO }))
      const before = await repository.forPeriod(htx, code, FROM, TO)
      expect(before.map(shape)).toEqual(['ai.proposal_approval_rate@1 htx', 'leaf.net_kg@1 htx', 'settlement.line_first_pass_rate@1 ' + scope])

      const outcome = await repository.appendSuperseding(periodRow('0.5000', { source_hash: `h-${run}-paid-later` }), at('2026-11-12T03:00:00Z'))
      expect(outcome).toMatchObject({ kind: 'superseded' })
      const after = await repository.forPeriod(htx, code, FROM, TO)

      expect(after.map(shape)).toEqual(before.map(shape))
      const same = (list: typeof before, id: string) => list.find((o) => o.metric_id === id)
      expect(same(after, 'leaf.net_kg')).toEqual(same(before, 'leaf.net_kg'))
      expect(same(after, 'ai.proposal_approval_rate')).toEqual(same(before, 'ai.proposal_approval_rate'))
      expect(same(before, 'settlement.line_first_pass_rate')).toMatchObject({ value: '0.2500' })
      expect(same(after, 'settlement.line_first_pass_rate')).toMatchObject({ value: '0.5000' })
      expect(same(after, 'settlement.line_first_pass_rate')!.id).not.toBe(same(before, 'settlement.line_first_pass_rate')!.id)
      // The first row is still there: a correction adds, it never replaces.
      const stored = await prisma.$queryRawUnsafe<{ value: string }[]>('SELECT value::text AS value FROM core.metric_observations WHERE htx_profile_id = $1 AND scope_key = $2 ORDER BY as_of', htx, scope)
      expect(stored.map((s) => s.value)).toEqual(['0.2500', '0.5000'])
    })

    it('the deprecated legacy definitions stay in metric_definitions, as the catalog has them, and cannot be deleted', async () => {
      const legacy = catalog.METRIC_CATALOG.filter((m) => m.status === 'deprecated')
      expect(legacy.map((m) => m.id).sort()).toEqual(['ai.proposal_reject_rate_legacy', 'payable.board_sum_legacy'])
      const rows = await prisma.$queryRawUnsafe<{ metric_id: string; version: number; status: string; unit: string; window_kind: string }[]>(
        "SELECT metric_id, version, status, unit, window_kind FROM core.metric_definitions WHERE status = 'deprecated' ORDER BY metric_id")
      expect(rows).toEqual(legacy.map((m) => ({ metric_id: m.id, version: m.version, status: 'deprecated', unit: m.unit, window_kind: m.window })).sort((a, b) => (a.metric_id < b.metric_id ? -1 : 1)))
      for (const m of legacy) expect(await attempt(`DELETE FROM core.metric_definitions WHERE metric_id = '${m.id}'`)).toMatch(/append-only/)
    })
  })
})

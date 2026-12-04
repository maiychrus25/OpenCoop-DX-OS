// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP16-04, the contract of the metric registry (Wave 5, lane 2, S1): what every consumer may rely on, pinned without a database.
// C1 source pack, C3 unit format, C5 UTC+7 windows, C6 method version lock, C12 the chatbot reads the board's number. The
// database half (C1 columns, C4, C7, C8) is in `db/metric-contract-postgres.integration.test.ts`. The golden fixture is SYNTHETIC.

import { DomainError, NotFoundError } from '@/domain/errors'
import { METRIC_CATALOG, ON_TIME_CLOSE_DAYS, type MetricCatalogEntry, type MetricRole } from '@/domain/metrics/catalog'
import { closedOnTime, ratioOf } from '@/domain/metrics/formulas'
import type { MetricSource, PeriodClosing, PeriodFacts } from '@/domain/metrics/ports/MetricSource'
import { computeTicket } from '@/domain/weighing/ticket-math'
import type { SettleInput } from '@/domain/ledger/settlement'
import { formatCooperativeSnapshot } from '@/domain/chatbot/cooperative-snapshot'
import type { BoardSource } from '@/domain/board/ports/BoardSource'
import { vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { DirectorBoardUseCase } from '@/application/board/DirectorBoardUseCase'
import { MetricReader, type MetricReading } from '@/application/metrics/MetricReader'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { GOLDEN as G } from './metrics-golden.fixture'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

const big = (n: number) => BigInt(n)
const DAY_MS = 24 * 60 * 60 * 1000
const E = G.expected
const ACTIVE = METRIC_CATALOG.filter((m) => m.status === 'active')
const idOf = (m: MetricCatalogEntry) => `${m.id}@${m.version}`

describe('C1: every source names the tables of one pack', () => {
  // The pack each active entry reads from, pinned: a new active entry must say which pack it belongs to.
  const PACK: Record<string, 'app_tea' | 'platform'> = {
    'leaf.net_kg@1': 'app_tea', 'leaf.amount_vnd@1': 'app_tea', 'ticket.void_rate@1': 'app_tea', 'payable.closed_unpaid_vnd@1': 'app_tea',
    'payable.open_total_vnd@1': 'app_tea', 'settlement.period_total_vnd@1': 'app_tea', 'settlement.close_to_paid_hours@1': 'app_tea',
    'settlement.line_first_pass_rate@1': 'app_tea', 'period_closed_on_time_rate@1': 'app_tea', 'northstar.settlement_line_ok_rate@1': 'app_tea',
    'ai.proposal_approval_rate@1': 'platform',
    // Wave 5 S7: the three agent definitions read only `platform` tables (agent_proposals, agent_runs).
    'ai.proposal_approval_rate@2': 'platform', 'ai.execution_success_rate@1': 'platform', 'ai.cost_per_outcome@1': 'platform',
  }

  it('pins one pack for every active entry and no other', () => {
    expect(Object.keys(PACK).sort()).toEqual(ACTIVE.map(idOf).sort())
  })

  it('every schema-qualified table in a source is of the pinned pack: exactly one pack, never a mix', () => {
    for (const m of ACTIVE) {
      const schemas = Array.from(new Set(Array.from(m.source.matchAll(/\b([a-z_]+)\.[a-z_]+/g)).map((x) => x[1]).filter((s) => ['app_tea', 'platform', 'core'].includes(s))))
      // northstar names its table without a schema and the external count D_ext; the others always qualify.
      expect(schemas).toEqual(m.id === 'northstar.settlement_line_ok_rate' ? [] : [PACK[idOf(m)]])
    }
    expect(findSource('northstar.settlement_line_ok_rate')).toContain('member_settlements')
  })

  it('a list source qualifies its first table only: every bare name after it is a table of the same pack, for every source that names more than one', () => {
    const appTea = new Set(['fresh_leaf_tickets', 'input_advances', 'member_ledger_entries', 'member_settlements', 'settlement_periods'])
    const lists = METRIC_CATALOG.filter((m) => m.source.includes(','))
    expect(lists.map((m) => m.id).sort()).toEqual(['payable.open_total_vnd', 'period_closed_on_time_rate', 'settlement.line_first_pass_rate'])
    for (const m of lists.filter((x) => x.id !== 'period_closed_on_time_rate')) {
      // The names after the first are bare tables of the pack. period_closed_on_time_rate lists columns of one table, so it is checked apart below.
      const bare = m.source.replace(/app_tea\./, '').split(',').map((t) => t.trim())
      expect({ id: m.id, ok: bare.every((t) => appTea.has(t)) }).toEqual({ id: m.id, ok: true })
    }
    expect(findSource('period_closed_on_time_rate')).toMatch(/^app_tea\.settlement_periods\.closed_at, date_to$/)
  })

  function findSource(id: string): string {
    return METRIC_CATALOG.find((m) => m.id === id)!.source
  }
})

describe('the golden fixture as a source (SYNTHETIC; the numbers recompute.py reproduces)', () => {
  const priced = Object.fromEntries(G.tickets.map((t) => [t.id, computeTicket({ grossKg: Number(t.gross), deductionPct: Number(t.ded), priceVndPerKg: G.price_vnd_per_kg })]))
  const sum = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0)
  const unpaidOf = (h: string) => sum(G.lines.filter((l) => l.hh === h && l.paid_at === null && l.stored_payable_vnd > 0), (l) => l.stored_payable_vnd)
  const closedAt = new Date(G.period.closed_at)
  const window = [vnDayStart(G.period.date_from).getTime(), vnDayStart(G.period.date_to).getTime() + DAY_MS]
  const households: SettleInput[] = G.households.flatMap((h) => {
    const leaf = G.tickets.filter((t) => t.hh === h && t.status === 'VALID' && t.line === null)
    const adv = G.open_advances.filter((a) => a.hh === h)
    if (leaf.length === 0 && adv.length === 0) return []
    return [{ leafVnd: leaf.reduce((s, t) => s + priced[t.id].amountVnd, big(0)), advancesVnd: big(sum(adv, (a) => a.amount_vnd)), outstandingVnd: big(sum(G.ledger.filter((e) => e.hh === h), (e) => e.amount_vnd) - unpaidOf(h)) }]
  })
  const lineFacts = (l: (typeof G.lines)[number]): PeriodFacts['lines'][number] => ({
    leaf_net_kg: G.tickets.filter((t) => t.line === l.id).reduce((s, t) => s + priced[t.id].netKg, 0).toFixed(1),
    payable_vnd: big(l.stored_payable_vnd),
    paid_at: l.paid_at ? new Date(l.paid_at) : null,
    voided_in_window: G.tickets.some((t) => t.hh === l.hh && t.status === 'VOIDED' && new Date(t.at).getTime() >= window[0] && new Date(t.at).getTime() < window[1]),
    adjusted_after_close: G.ledger.some((e) => e.hh === l.hh && e.type === 'ADJUSTMENT' && new Date((e as { created_at?: string }).created_at ?? 0) > closedAt),
  })
  const closing: PeriodClosing = { code: 'P1', date_to: G.period.date_to, status: 'CLOSED', closed_at: closedAt }
  const proposals = G.proposals.filter((p) => p.decided_at && ['approved', 'sent_to_staff_app', 'executed', 'failed', 'rejected'].includes(p.status) && p.channel !== 'autopilot' && new Date(p.decided_at).getTime() >= new Date(G.as_of).getTime() - 28 * DAY_MS)

  const calls: string[] = []
  const asked: string[] = []
  const source: MetricSource = {
    leafBetween: async (_h, from, to) => { calls.push(`leaf:${from.toISOString()}|${to.toISOString()}`); return { net_kg: E['leaf_day_2026-11-20'].net_kg, amount_vnd: big(E['leaf_day_2026-11-20'].amount_vnd), tickets: E['leaf_day_2026-11-20'].tickets } },
    ticketCounts: async () => E.ticket_void_rate_period_P1,
    closedUnpaidVnd: async () => big(E.payable_closed_unpaid_vnd),
    openPayableInputs: async (_h, day) => { asked.push(`openPayable:${day}`); return { closedUnpaidVnd: big(E.payable_closed_unpaid_vnd), households } },
    periodLines: async () => ({ period_id: 'p-1', status: 'CLOSED', date_from: G.period.date_from, date_to: G.period.date_to, total_vnd: big(E.period_total_payable_vnd.all), paid_vnd: big(E.period_total_payable_vnd.paid) }),
    periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: true, lines: G.lines.map(lineFacts) }),
    periodsEnding: async () => [closing],
    periodsClosedSince: async () => [closing],
    agentEnabled: async () => true,
    humanDecisions: async (_h, from, to) => { asked.push(`decisions:${from.toISOString()}|${to.toISOString()}`); return { decided: proposals.length, approved: proposals.filter((p) => p.status !== 'rejected').length } },
    // The fixture has no agent proposals or runs: these three return the literals the three pins below are worked out from by hand.
    agentDecisions: async () => ({ decided: 12, approved: 9 }),
    agentExecutions: async () => ({ run: 8, ok: 5 }),
    agentCostAndOutcomes: async () => ({ costUsd: '2.0000', unknownCostRuns: 0, achieved: 3 }),
  }
  const AS_OF = new Date(G.as_of)
  const DAY = { from: '2026-11-20', to: '2026-11-20' }
  const P15 = { from: G.period.date_to, to: G.period.date_to }
  // Four pins (leaf.net_kg, leaf.amount_vnd, payable.closed_unpaid_vnd, settlement.period_total_vnd) are passed through from the fake source: they pin
  // only which field the reader takes. The method of those four (the SQL sums) is locked by `db/metrics-postgres.integration.test.ts`, and the kg and
  // VND spelling through the real source by the Postgres suite of this contract (C3).
  // One case per active entry: who reads, the scope and the window, and the value pinned by hand or by the fixture.
  // Hand arithmetic where the fixture has no single number: period_closed_on_time_rate@1 of P1 (last day 2026-11-15, K = 3): deadline
  // 2026-11-15 00:00+07 + 4 days = 2026-11-18T17:00Z; P1 closed 2026-11-16T03:00Z is before it, so 1 on time of 1 period = 1.0000.
  const CASES: { id: string; version?: number; role: MetricRole; scope: string; period: { from: string; to: string } | null; state: 'ok' | 'na'; value: string | null }[] = [
    { id: 'leaf.net_kg', role: 'manager', scope: 'htx', period: DAY, state: 'ok', value: E['leaf_day_2026-11-20'].net_kg },
    { id: 'leaf.amount_vnd', role: 'manager', scope: 'htx', period: DAY, state: 'ok', value: String(E['leaf_day_2026-11-20'].amount_vnd) },
    { id: 'ticket.void_rate', role: 'manager', scope: 'htx', period: { from: G.period.date_from, to: G.period.date_to }, state: 'ok', value: '0.1429' }, // 1 of 7
    { id: 'payable.closed_unpaid_vnd', role: 'manager', scope: 'htx', period: null, state: 'ok', value: String(E.payable_closed_unpaid_vnd) },
    { id: 'payable.open_total_vnd', role: 'manager', scope: 'htx', period: null, state: 'ok', value: String(E.payable_open_total_vnd) },
    { id: 'settlement.period_total_vnd', role: 'manager', scope: 'period:P1', period: null, state: 'ok', value: String(E.period_total_payable_vnd.all) },
    { id: 'settlement.close_to_paid_hours', role: 'manager', scope: 'period:P1', period: null, state: 'ok', value: E.close_to_paid_hours.median.toFixed(1) },
    { id: 'settlement.line_first_pass_rate', role: 'manager', scope: 'period:P1', period: null, state: 'ok', value: '0.2500' }, // 1 of 4
    { id: 'period_closed_on_time_rate', role: 'manager', scope: 'htx', period: P15, state: 'ok', value: '1.0000' },
    { id: 'northstar.settlement_line_ok_rate', role: 'manager', scope: 'period:P1', period: null, state: 'na', value: null }, // D_ext missing, never a rate
    { id: 'ai.proposal_approval_rate', role: 'manager', scope: 'htx', period: null, state: 'ok', value: '0.6667' }, // 4 of 6
    // Wave 5 S7, by hand from the three literals of the fake source: 9 of 12 = 0.75; 5 of 8 = 0.625; 2.0000 USD over 3 achieved = 0.66666..., half up at four decimals = 0.6667.
    { id: 'ai.proposal_approval_rate', version: 2, role: 'manager', scope: 'htx', period: null, state: 'ok', value: '0.7500' },
    { id: 'ai.execution_success_rate', role: 'manager', scope: 'htx', period: null, state: 'ok', value: '0.6250' },
    { id: 'ai.cost_per_outcome', role: 'manager', scope: 'htx', period: null, state: 'ok', value: '0.6667' },
  ]
  const readCase = (c: (typeof CASES)[number]) => new MetricReader(source).read({ htxProfileId: 'syn-htx', role: c.role }, c.id, c.version ?? 1, c.scope, c.period, AS_OF, 'synthetic')
  let readings: { c: (typeof CASES)[number]; r: MetricReading }[]
  beforeAll(async () => { readings = await Promise.all(CASES.map(async (c) => ({ c, r: await readCase(c) }))) })

  describe('C3: unit and currency', () => {
    it('the unit of every entry is one of VND, kg, ratio, hours, USD', () => {
      for (const m of METRIC_CATALOG) expect(['VND', 'kg', 'ratio', 'hours', 'USD']).toContain(m.unit)
    })

    const FORMAT: Record<string, RegExp> = { VND: /^-?\d+$/, kg: /^\d+\.\d$/, ratio: /^\d\.\d{4}$/, hours: /^-?\d+\.\d$/, USD: /^\d+\.\d{4}$/ }
    it('every ok reading on the golden fixture matches the format of its unit, and every unit is exercised', () => {
      const units = new Set<string>()
      for (const { c, r } of readings.filter((x) => x.c.state === 'ok')) {
        const unit = ACTIVE.find((m) => m.id === c.id)!.unit
        expect(r.state).toBe('ok')
        expect({ id: c.id, value: r.value }).toEqual({ id: c.id, value: expect.stringMatching(FORMAT[unit]) })
        units.add(unit)
      }
      expect(Array.from(units).sort()).toEqual(['USD', 'VND', 'hours', 'kg', 'ratio'])
    })

    // Product change that turns this red: a USD figure shown with a float, with other than four fraction digits, or negative.
    it('USD is decimal text with exactly four fraction digits and never negative: the division rounds half up and never goes through a float', async () => {
      const cost = (costUsd: string, achieved: number) => new MetricReader({ ...source, agentCostAndOutcomes: async () => ({ costUsd, unknownCostRuns: 0, achieved }) })
        .read({ htxProfileId: 'syn-htx', role: 'manager' }, 'ai.cost_per_outcome', 1, 'htx', null, AS_OF, 'synthetic')
      for (const [sum, n, want] of [['0.0000', 1, '0.0000'], ['0.0001', 2, '0.0001'], ['0.0001', 3, '0.0000'], ['10.0000', 3, '3.3333'], ['0.3000', 1, '0.3000'], ['12345678.9012', 7, '1763668.4145']] as const) {
        const r = await cost(sum, n)
        expect({ sum, n, value: r.value }).toEqual({ sum, n, value: want })
        expect(r.value).toMatch(/^\d+\.\d{4}$/)
      }
    })

    it('a ratio keeps four decimals at both ends, and a count behind a rate is a whole number', () => {
      expect(ratioOf(0, 5)).toEqual({ state: 'ok', value: '0.0000' })
      expect(ratioOf(5, 5)).toEqual({ state: 'ok', value: '1.0000' })
      for (const { r } of readings.filter((x) => x.r.numerator !== null)) {
        expect(r.numerator).toMatch(/^\d+$/)
        expect(r.denominator).toMatch(/^\d+$/)
      }
    })

    it('a reading that is not ok carries no value and says insufficient_evidence, never 0', () => {
      const na = readings.find((x) => x.c.state === 'na')!.r
      expect(na).toMatchObject({ state: 'na', value: null, data_status: 'insufficient_evidence' })
      expect(ratioOf(0, 0)).toEqual({ state: 'missing' })
    })
  })

  describe('C6: the method version is locked', () => {
    it('every active id@version has a pinned golden value, and the pins name no other entry (a new active entry without a pin fails)', () => {
      expect(CASES.map((c) => `${c.id}@${c.version ?? 1}`).sort()).toEqual(ACTIVE.map(idOf).sort())
    })

    it.each(CASES.map((c) => [`${c.id}@${c.version ?? 1}`, c] as const))('MetricReader computes %s to its pinned value', async (_key, c) => {
      const r = readings.find((x) => x.c === c)!.r
      expect({ state: r.state, value: r.value, version: r.version, published: r.published }).toEqual({ state: c.state, value: c.value, version: c.version ?? 1, published: false })
    })

    it('MetricReader refuses one version above the highest version of every id and does not guess a formula for it', async () => {
      const highest = new Map<string, number>()
      for (const m of METRIC_CATALOG) highest.set(m.id, Math.max(highest.get(m.id) ?? 0, m.version))
      // The loop can never run on nothing: one probe per distinct id of the catalog.
      expect(highest.size).toBe(new Set(METRIC_CATALOG.map((m) => m.id)).size)
      expect(highest.size).toBeGreaterThan(0)
      let probed = 0
      for (const [id, version] of Array.from(highest)) {
        const next = new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, id, version + 1, 'htx', DAY, AS_OF, 'synthetic')
        await expect(next).rejects.toBeInstanceOf(NotFoundError)
        probed += 1
      }
      expect(probed).toBe(highest.size)
    })

    it('the reader selects by id and version: an active leaf.net_kg@2 with no formula is refused, not computed with the version 1 formula', async () => {
      let Reader!: typeof MetricReader
      jest.isolateModules(() => {
        jest.doMock('@/domain/metrics/catalog', () => {
          const real = jest.requireActual('@/domain/metrics/catalog') as typeof import('@/domain/metrics/catalog')
          const v2 = { ...real.METRIC_CATALOG.find((m) => m.id === 'leaf.net_kg')!, version: 2 }
          const catalog = [...real.METRIC_CATALOG, v2]
          return { ...real, METRIC_CATALOG: catalog, findMetric: (id: string, version: number) => catalog.find((m) => m.id === id && m.version === version) }
        })
        Reader = require('@/application/metrics/MetricReader').MetricReader
      })
      jest.dontMock('@/domain/metrics/catalog')
      calls.length = 0
      await expect(new Reader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, 'leaf.net_kg', 2, 'htx', DAY, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
      expect(calls).toEqual([]) // the source was never asked
    })

    it('a deprecated formula is registered but never computed', async () => {
      for (const m of METRIC_CATALOG.filter((x) => x.status === 'deprecated')) {
        await expect(new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, m.id, m.version, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
      }
    })
  })

  describe('C5: UTC+7', () => {
    it('vnDayStart of 2026-12-31 is 2026-12-30T17:00Z, and a window is [from 00:00 VN, to+1 00:00 VN)', async () => {
      expect(vnDayStart('2026-12-31').toISOString()).toBe('2026-12-30T17:00:00.000Z')
      calls.length = 0
      await new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, 'leaf.net_kg', 1, 'htx', { from: '2026-12-30', to: '2026-12-31' }, AS_OF, 'synthetic')
      await new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, 'leaf.net_kg', 1, 'htx', { from: '2026-12-31', to: '2027-01-01' }, AS_OF, 'synthetic')
      await new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, 'leaf.net_kg', 1, 'htx', { from: '2028-02-29', to: '2028-02-29' }, AS_OF, 'synthetic')
      expect(calls).toEqual([
        'leaf:2026-12-29T17:00:00.000Z|2026-12-31T17:00:00.000Z', // the end is 2026-12-31 24:00 VN, not included
        'leaf:2026-12-30T17:00:00.000Z|2027-01-01T17:00:00.000Z', // across the year
        'leaf:2028-02-28T17:00:00.000Z|2028-02-29T17:00:00.000Z', // the leap day is a day
      ])
    })

    it('the daily run: at 16:59:59.999Z the window is the VN day before the VN day of now, one millisecond later (17:00:00Z) it moves one day on', async () => {
      const window = async (now: Date) => {
        const asked: { id: string; period: unknown; asOf: string }[] = []
        const reader = { read: jest.fn(async (_c: unknown, id: string, _v: number, _s: string, period: unknown, asOf: Date) => { asked.push({ id, period, asOf: asOf.toISOString() }); throw new DomainError('stop') }) }
        const previous = process.env.DXOS_METRIC_SHADOW
        process.env.DXOS_METRIC_SHADOW = '1'
        try {
          const repository = { append: jest.fn(), appendSuperseding: jest.fn(), forPeriod: jest.fn() }
          await new RecordMetricObservationsUseCase(reader as unknown as MetricReader, source, repository, () => now).executeDaily({ htxProfileId: 'syn-htx', role: 'manager' }, 'synthetic', 'scheduler')
          expect(repository.append).not.toHaveBeenCalled()
        } finally {
          if (previous === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = previous
        }
        return asked.find((a) => a.id === 'leaf.net_kg')!
      }
      // 2026-12-02T16:59:59.999Z is 23:59:59.999 of 2026-12-02 in Vietnam: yesterday is 2026-12-01, read as of 00:00 VN of 2026-12-02.
      expect(await window(new Date('2026-12-02T16:59:59.999Z'))).toEqual({ id: 'leaf.net_kg', period: { from: '2026-12-01', to: '2026-12-01' }, asOf: '2026-12-01T17:00:00.000Z' })
      expect(await window(new Date('2026-12-02T17:00:00.000Z'))).toEqual({ id: 'leaf.net_kg', period: { from: '2026-12-02', to: '2026-12-02' }, asOf: '2026-12-02T17:00:00.000Z' })
      // Across a year: 2026-12-31T17:00Z is 2027-01-01 00:00 VN, so the window is New Year's Eve.
      expect(await window(new Date('2026-12-31T17:00:00.000Z'))).toMatchObject({ period: { from: '2026-12-31', to: '2026-12-31' } })
      expect(vnDayOf(new Date('2026-12-02T16:59:59.999Z'))).toBe('2026-12-02')
    })

    it('the two instants that follow the clock are cut at UTC+7: the approval window is 28 days to as_of, the open payable day is the VN day before as_of', async () => {
      asked.length = 0
      const read = (id: string) => new MetricReader(source).read({ htxProfileId: 'syn-htx', role: 'manager' }, id, 1, 'htx', null, AS_OF, 'synthetic')
      await read('ai.proposal_approval_rate')
      await read('payable.open_total_vnd')
      // as_of 2026-11-29T17:00Z is 2026-11-30 00:00 VN: the last millisecond before it is on the VN day 2026-11-29.
      expect(asked).toEqual(['decisions:2026-11-01T17:00:00.000Z|2026-11-29T17:00:00.000Z', 'openPayable:2026-11-29'])
    })

    it('the on-time deadline is the end of the last day plus K days, across a month, a year and a leap February, to the millisecond', () => {
      expect(ON_TIME_CLOSE_DAYS).toBe(3)
      // [last day, the deadline instant]: the last day 00:00+07, plus 1 + 3 days.
      const CASES_DEADLINE: [string, string][] = [
        ['2026-11-28', '2026-12-01T17:00:00.000Z'], // month boundary
        ['2026-12-29', '2027-01-01T17:00:00.000Z'], // year boundary
        ['2026-02-26', '2026-03-01T17:00:00.000Z'], // February of a common year has 28 days
        ['2028-02-27', '2028-03-01T17:00:00.000Z'], // 2028 is a leap year, 29 days
      ]
      for (const [dateTo, deadline] of CASES_DEADLINE) {
        const at = new Date(deadline).getTime()
        const closed = (t: number) => ({ date_to: dateTo, status: 'CLOSED' as const, closed_at: new Date(t) })
        const asOf = new Date(at + 10 * DAY_MS)
        expect(closedOnTime([closed(at - 1)], asOf, ON_TIME_CLOSE_DAYS)).toMatchObject({ on_time: 1, late_closed: 0 })
        expect(closedOnTime([closed(at)], asOf, ON_TIME_CLOSE_DAYS)).toMatchObject({ on_time: 0, late_closed: 1 })
      }
    })
  })
})

describe('C12: the chatbot reads the number the board shows', () => {
  // 2026-11-20 12:00 in Vietnam, the golden day: 79.4 kg on 3 tickets; the board's payable sum is the legacy 1.845.000 (closed unpaid
  // 1.000.000 + open leaf 1.064.000 - open advances 219.000), which is not the registry's payable.open_total_vnd (1.875.000).
  const NOW = new Date('2026-11-20T05:00:00Z')
  const today = vnDayStart('2026-11-20').getTime()
  const parts = E.payable_open_parts_vnd
  const boardSource: BoardSource = {
    leafBetween: async (_h, from) => (from.getTime() === today ? { net_kg: 79.4, amount_vnd: big(E['leaf_day_2026-11-20'].amount_vnd), tickets: E['leaf_day_2026-11-20'].tickets } : { net_kg: 0, amount_vnd: big(0), tickets: 0 }),
    prices: async () => ({ published: false, grades: [] }),
    payable: async () => ({ unpaid_lines_vnd: big(parts.closed_unpaid), unsettled_leaf_vnd: big(parts.open_leaf), unsettled_advances_vnd: big(-parts.open_advances) }),
    dryStock: async () => [],
    parcelsInWithdrawal: async () => 0,
    outOfBandBatchesSince: async () => 0,
    openBatchesOnOrBefore: async () => 0,
    stockRowsOnOrBefore: async () => 0,
    receivables: async () => ({ outstanding_vnd: '0', overdue_count: 0, overdue_vnd: '0', partners: [] }),
    draftPeriods: async () => [],
    unpaidLinesClosedBefore: async () => 0,
  }

  it('formatCooperativeSnapshot of the board output carries the leaf kg and the payable total of the same fixture', async () => {
    const board = await new DirectorBoardUseCase(boardSource).read('syn-htx', NOW, 'manager')
    expect(board.leaf).toMatchObject({ net_kg: 79.4, tickets: 3 })
    expect(board.payable?.total_vnd).toBe(String(E.payable_board_legacy_vnd))
    const text = formatCooperativeSnapshot(board, 'manager')
    expect(text).toContain('Búp tươi hôm nay: 79,4 kg, 3 phiếu cân')
    expect(text).toContain('Phải trả xã viên: 1.845.000 đ.')
  })

  it('the officer gets the kg and no money line, the accountant the money line', async () => {
    const board = await new DirectorBoardUseCase(boardSource).read('syn-htx', NOW, 'manager')
    expect(formatCooperativeSnapshot(board, 'officer')).toContain('79,4 kg')
    expect(formatCooperativeSnapshot(board, 'officer')).not.toContain('Phải trả xã viên')
    expect(formatCooperativeSnapshot(board, 'accountant')).toContain('Phải trả xã viên: 1.845.000 đ.')
  })
})

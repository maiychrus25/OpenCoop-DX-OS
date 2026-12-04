// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, ValidationError } from '@/domain/errors'
import type { MetricRole } from '@/domain/metrics/catalog'
import { MetricFigureBusyError, type MetricObservationRepository, type NewMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { MetricReader } from '@/application/metrics/MetricReader'
import type { DataQualityIssueRepository, NewDataQualityIssue } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import { metricRecordId } from '@/domain/metrics/quality'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { logger } from '@/lib/logger'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

const big = (n: number) => BigInt(n)
// The window is the period P1, 2026-11-01 to 2026-11-15, closed on 2026-11-16 10:00 VN. Its snapshot is stamped 2026-11-16 00:00 VN
// (= 2026-11-15T17:00Z); its on-time deadline (K = 3) is 2026-11-19 00:00 VN (= 2026-11-18T17:00Z).
const NOW = new Date('2026-11-29T05:00:00Z')
const FRESH = new Date('2026-11-16T05:00:00Z')
const WINDOW = { from: '2026-11-01', to: '2026-11-15' }
const AS_OF = new Date('2026-11-15T17:00:00Z')
const DEADLINE = new Date('2026-11-18T17:00:00Z')
const CLOSED_AT = new Date('2026-11-16T03:00:00Z')
const PAID_AT = new Date('2026-11-17T03:00:00Z')

const line = (paid: Date | null, payable = 300000) => ({ leaf_net_kg: '10.0', payable_vnd: big(payable), paid_at: paid, voided_in_window: false, adjusted_after_close: false })

function source(over: Partial<MetricSource> = {}): MetricSource & { reads: string[] } {
  const reads: string[] = []
  const seen = <T,>(name: string, value: T) => (...args: unknown[]) => { reads.push(`${name}:${args.length}`); return Promise.resolve(value) }
  const closing = { code: 'P1', date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: CLOSED_AT }
  return {
    reads,
    leafBetween: seen('leafBetween', { net_kg: '79.4', amount_vnd: big(794000), tickets: 3 }),
    ticketCounts: seen('ticketCounts', { voided: 1, total: 7 }),
    closedUnpaidVnd: seen('closedUnpaidVnd', big(1000000)),
    openPayableInputs: seen('openPayableInputs', { closedUnpaidVnd: big(1000000), households: [{ leafVnd: big(300000), advancesVnd: big(0), outstandingVnd: big(0) }] }),
    periodLines: seen('periodLines', { period_id: 'p-1', status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-15', total_vnd: big(1800000), paid_vnd: big(800000) }),
    periodFacts: seen('periodFacts', { status: 'CLOSED' as const, closed_at: CLOSED_AT, next_period_closed: true, lines: [line(PAID_AT, 500000), line(null)] }),
    periodsEnding: seen('periodsEnding', [closing]),
    periodsClosedSince: seen('periodsClosedSince', [closing]),
    agentEnabled: seen('agentEnabled', true),
    humanDecisions: seen('humanDecisions', { decided: 6, approved: 4 }),
    agentDecisions: seen('agentDecisions', { decided: 12, approved: 9 }),
    agentExecutions: seen('agentExecutions', { run: 8, ok: 5 }),
    agentCostAndOutcomes: seen('agentCostAndOutcomes', { costUsd: '2.0000', unknownCostRuns: 0, achieved: 3 }),
    ...over,
  }
}

type Stored = NewMetricObservation & { id: string }

/** The table as the writer sees it: the unique key refuses a second row, and `newestFor` skips a row another one supersedes. */
function memoryRepository() {
  const rows: Stored[] = []
  const keyOf = (r: NewMetricObservation) => [r.htx_profile_id, r.metric_id, r.version, r.scope_key, r.period_from.toISOString(), r.period_to.toISOString(), r.as_of.toISOString()].join('|')
  const repository: MetricObservationRepository = {
    append: async (row) => {
      const same = rows.find((r) => keyOf(r) === keyOf(row))
      if (same) return { added: false, stored_hash: same.source_hash }
      const id = `row-${rows.length + 1}`
      rows.push({ ...row, id })
      return { added: true, id }
    },
    appendSuperseding: async (row, supersedeAsOf) => {
      const mine = rows.filter((r) => r.htx_profile_id === row.htx_profile_id && r.metric_id === row.metric_id && r.version === row.version && r.scope_key === row.scope_key && !rows.some((x) => x.supersedes_id === r.id))
      mine.sort((x, y) => y.as_of.getTime() - x.as_of.getTime())
      const newest = mine[0]
      if (!newest) {
        const first = await repository.append(row)
        return first.added ? { kind: 'inserted' } : { kind: 'changed', stored_hash: first.stored_hash }
      }
      if (newest.source_hash === row.source_hash) return { kind: 'existing' }
      if (newest.as_of.getTime() > supersedeAsOf.getTime()) return { kind: 'existing' } // a run that read before a newer row was written
      const next = await repository.append({ ...row, as_of: supersedeAsOf, supersedes_id: newest.id })
      return next.added ? { kind: 'superseded', previous_id: newest.id } : { kind: 'changed', stored_hash: next.stored_hash }
    },
    forPeriod: async () => [],
  }
  return { rows, repository }
}

const caller = (role: MetricRole = 'manager', htxProfileId = 'htx-1') => ({ htxProfileId, role })
const before = process.env.DXOS_METRIC_SHADOW
const find = (rows: Stored[], id: string, scope?: string) => rows.filter((r) => r.metric_id === id && (scope === undefined || r.scope_key === scope))

describe('RecordMetricObservationsUseCase', () => {
  const build = (over: Partial<MetricSource> = {}, now = NOW) => {
    const clock = { now }
    const src = source(over)
    const store = memoryRepository()
    return { src, clock, ...store, useCase: new RecordMetricObservationsUseCase(new MetricReader(src), src, store.repository, () => clock.now) }
  }
  beforeEach(() => { process.env.DXOS_METRIC_SHADOW = '1'; jest.clearAllMocks() })
  afterEach(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

  it('does nothing while the shadow flag is off: no read, no row', async () => {
    delete process.env.DXOS_METRIC_SHADOW
    const { useCase, src, rows } = build()
    expect(await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')).toBeNull()
    expect(await useCase.executeDaily(caller(), 'synthetic', 'scheduler')).toBeNull()
    expect(src.reads).toEqual([])
    expect(rows).toHaveLength(0)
  })

  it('appends one row per figure the day after the window: the window ones, the two instants, the 28-day one and the four of the closed period; the rate is not due yet', async () => {
    const { useCase, rows } = build({}, FRESH)
    const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    // as_of is 00:00 Vietnam time of the day after the window; every window is half open [from, to).
    // Row counts of this file rose by 3 (10 to 13, 8 to 11, 6 to 9, 5 to 8, 1 to 4 for a cooperative without tea-core): the three Wave 5 agent
    // definitions (approval v2, execution success, cost per outcome) are 28-day, manager, htx figures, none of them tea, so each stores one row.
    expect(result).toMatchObject({ inserted: 13, existing: 0, superseded: [], changed: [], window: WINDOW, as_of: AS_OF.toISOString() })
    expect(result!.not_stored).toEqual([{ metric_id: 'period_closed_on_time_rate', scope: 'htx', reason: 'not_due' }])
    expect(rows.map((r) => `${r.metric_id}@${r.version} ${r.scope_key}`).sort()).toEqual([
      'ai.cost_per_outcome@1 htx', 'ai.execution_success_rate@1 htx', 'ai.proposal_approval_rate@1 htx', 'ai.proposal_approval_rate@2 htx', 'leaf.amount_vnd@1 htx', 'leaf.net_kg@1 htx', 'northstar.settlement_line_ok_rate@1 period:P1', 'payable.closed_unpaid_vnd@1 htx', 'payable.open_total_vnd@1 htx',
      'settlement.close_to_paid_hours@1 period:P1', 'settlement.line_first_pass_rate@1 period:P1', 'settlement.period_total_vnd@1 period:P1', 'ticket.void_rate@1 htx',
    ])
    expect(rows.some((r) => r.metric_id.endsWith('_legacy'))).toBe(false)
    // The north star has no external ledger count: it is stored as na with no value, never as 0.
    expect(find(rows, 'northstar.settlement_line_ok_rate')[0]).toMatchObject({ state: 'na', value: null, numerator: null, denominator: null })
  })

  it('stores every mandatory field: value, window, method version, source, data status and provenance', async () => {
    const { useCase, rows } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'real', 'manager:u1')
    expect(find(rows, 'leaf.net_kg')[0]).toMatchObject({
      htx_profile_id: 'htx-1', version: 1, scope_key: 'htx', value: '79.4', state: 'ok', data_status: 'real', published_by: 'manager:u1', supersedes_id: null,
      period_from: new Date('2026-10-31T17:00:00Z'), period_to: AS_OF, as_of: AS_OF,
      source_ref: { reader: 'MetricReader', formula_ref: 'leaf.net_kg@1', read_at: FRESH.toISOString() },
    })
    expect(find(rows, 'leaf.net_kg')[0].source_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(find(rows, 'ticket.void_rate')[0]).toMatchObject({ value: '0.1429', numerator: '1', denominator: '7' })
    // A settlement figure is keyed by its period; its first row is stamped with the closing instant.
    expect(find(rows, 'settlement.close_to_paid_hours')[0]).toMatchObject({ scope_key: 'period:P1', as_of: CLOSED_AT, value: '24.0' })
  })

  it('is idempotent: a second run adds nothing and leaves the first rows as they were', async () => {
    const { useCase, rows } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const first = JSON.stringify(rows)
    const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u2')
    expect(again).toMatchObject({ inserted: 0, existing: 13, superseded: [], changed: [] })
    expect(rows).toHaveLength(13)
    expect(JSON.stringify(rows)).toBe(first)
  })

  it('stores a reading with no data as insufficient evidence with a null value, never 0; no agent enabled is na, not missing', async () => {
    const { useCase, rows } = build({ ticketCounts: async () => ({ voided: 0, total: 0 }), humanDecisions: async () => ({ decided: 0, approved: 0 }) }, FRESH)
    await useCase.execute(caller(), WINDOW, 'real', 'manager:u1')
    for (const id of ['ticket.void_rate', 'ai.proposal_approval_rate']) {
      expect(find(rows, id)[0]).toMatchObject({ state: 'missing', value: null, numerator: null, denominator: null, data_status: 'insufficient_evidence' })
    }
    const off = build({ agentEnabled: async () => false }, FRESH)
    await off.useCase.execute(caller(), WINDOW, 'real', 'manager:u1')
    expect(find(off.rows, 'ai.proposal_approval_rate')[0]).toMatchObject({ state: 'na', value: null })
  })

  it('does not store a failed reading, so that a later run can store it; the others are stored', async () => {
    let broken = true
    const { useCase, rows } = build({ leafBetween: async () => { if (broken) throw new Error('db down'); return { net_kg: '1.0', amount_vnd: big(10), tickets: 1 } } }, FRESH)
    const first = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(first!.not_stored.filter((n) => n.reason === 'error').map((n) => n.metric_id).sort()).toEqual(['leaf.amount_vnd', 'leaf.net_kg'])
    expect(rows.some((r) => r.metric_id.startsWith('leaf.'))).toBe(false)
    expect(rows).toHaveLength(11)
    broken = false
    const second = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(second).toMatchObject({ inserted: 2, existing: 11 })
  })

  it('stores nothing of a settlement metric when no closed period ends in the window, and not a draft period', async () => {
    const none = build({ periodsEnding: async () => [] }, FRESH)
    expect(await none.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')).toMatchObject({ inserted: 9 })
    const draft = build({ periodsEnding: async () => [{ code: 'P2', date_to: '2026-11-15', status: 'DRAFT', closed_at: null }] })
    const result = await draft.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(draft.rows.some((r) => r.scope_key.startsWith('period:'))).toBe(false)
    // Read on 2026-11-29 the draft is past its deadline: late, so 0 of 1, and the two instants are too late to store.
    expect(result!.inserted).toBe(8)
    expect(find(draft.rows, 'period_closed_on_time_rate')[0]).toMatchObject({ state: 'ok', value: '0.0000', numerator: '0', denominator: '1', as_of: DEADLINE })
  })

  it('does not store an instant figure read more than a day after its as_of: too_late, and it is not read', async () => {
    const late = build()
    const result = await late.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(result!.not_stored).toEqual(expect.arrayContaining([
      { metric_id: 'payable.closed_unpaid_vnd', scope: 'htx', reason: 'too_late' },
      { metric_id: 'payable.open_total_vnd', scope: 'htx', reason: 'too_late' },
    ]))
    expect(find(late.rows, 'payable.closed_unpaid_vnd')).toHaveLength(0)
    expect(find(late.rows, 'payable.open_total_vnd')).toHaveLength(0)
    expect(late.src.reads.some((r) => r.startsWith('closedUnpaidVnd') || r.startsWith('openPayableInputs'))).toBe(false)
    // The window figures are read from rows that do not move, so they are still stored.
    expect(find(late.rows, 'leaf.net_kg')).toHaveLength(1)
    const fresh = build({}, FRESH)
    await fresh.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(find(fresh.rows, 'payable.open_total_vnd')).toHaveLength(1)
    expect(find(fresh.rows, 'payable.closed_unpaid_vnd')).toHaveLength(1)
  })

  it('stores period_closed_on_time_rate only from the last deadline on, read as of that instant: one millisecond before it is not_due', async () => {
    const early = build({}, new Date(DEADLINE.getTime() - 1))
    const refused = await early.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(refused!.not_stored).toContainEqual({ metric_id: 'period_closed_on_time_rate', scope: 'htx', reason: 'not_due' })
    expect(find(early.rows, 'period_closed_on_time_rate')).toHaveLength(0)
    const due = build({}, DEADLINE)
    await due.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(find(due.rows, 'period_closed_on_time_rate')[0]).toMatchObject({
      value: '1.0000', as_of: DEADLINE, period_from: new Date('2026-10-31T17:00:00Z'), period_to: AS_OF,
    })
  })

  it('scenario A: a draft that closes late after the first run changes nothing already stored, and raises no incident', async () => {
    const draft = [{ code: 'P2', date_to: '2026-11-15', status: 'DRAFT' as const, closed_at: null }]
    const { useCase, src, rows } = build({ periodsEnding: async () => draft }, new Date(DEADLINE.getTime() + 60_000))
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const first = find(rows, 'period_closed_on_time_rate')
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ value: '0.0000', as_of: DEADLINE })
    // The period is closed two days past the deadline; the rate as of the deadline is the same, so its hash is too.
    src.periodsEnding = async () => [{ code: 'P2', date_to: '2026-11-15', status: 'CLOSED', closed_at: new Date('2026-11-20T03:00:00Z') }]
    const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(again!.changed).toEqual([])
    expect(find(rows, 'period_closed_on_time_rate')).toHaveLength(1)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('scenario B: a line paid after the first run adds a superseding row, and the first row stays as it was', async () => {
    const { useCase, src, clock, rows } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const first = find(rows, 'settlement.close_to_paid_hours', 'period:P1')
    expect(first).toHaveLength(1)
    // One line is still unpaid, so the figure is provisional.
    expect(first[0].quality).toMatchObject({ provisional: true })
    const firstSnapshot = JSON.stringify(first[0])
    src.periodFacts = async () => ({ status: 'CLOSED', closed_at: CLOSED_AT, next_period_closed: true, lines: [line(PAID_AT, 500000), line(new Date('2026-11-18T03:00:00Z'))] })
    clock.now = new Date('2026-11-19T05:00:00Z')
    const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const paid = find(rows, 'settlement.close_to_paid_hours', 'period:P1')
    expect(paid).toHaveLength(2)
    expect(JSON.stringify(paid[0])).toBe(firstSnapshot)
    expect(paid[1]).toMatchObject({ supersedes_id: first[0].id, as_of: clock.now, published_by: 'manager:u1', value: '36.0' })
    expect(paid[1].quality).not.toHaveProperty('provisional')
    expect(again!.superseded).toContainEqual({ metric_id: 'settlement.close_to_paid_hours', scope_key: 'period:P1', previous_id: first[0].id })
    // The only first row of this run is the rate, whose deadline has passed by then.
    expect(again!.inserted).toBe(1)
    // A third run with the same sources adds nothing: the newest row has the same figures.
    const third = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(third!.superseded).toEqual([])
    expect(find(rows, 'settlement.close_to_paid_hours', 'period:P1')).toHaveLength(2)
  })

  it('hands every settlement figure to the repository as one atomic step (the lock lives there), and never does a read then an append itself', async () => {
    const { useCase, repository } = build({}, FRESH)
    const superseding = jest.spyOn(repository, 'appendSuperseding')
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    // The four settlement figures of period P1 go through it; the others use the plain append of the unique key.
    expect(superseding.mock.calls.map(([row]) => row.metric_id).sort()).toEqual(['northstar.settlement_line_ok_rate', 'settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'settlement.period_total_vnd'])
  })

  it('marks a first-pass rate provisional while condition (c) is open (no later period closed), even when every line is paid', async () => {
    const paid = (next: boolean) => ({ periodFacts: async () => ({ status: 'CLOSED' as const, closed_at: CLOSED_AT, next_period_closed: next, lines: [line(PAID_AT, 500000), line(PAID_AT)] }) })
    const open = build(paid(false), FRESH)
    await open.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(find(open.rows, 'settlement.line_first_pass_rate')[0].quality).toMatchObject({ provisional: true, adjustments_open: true })
    expect(find(open.rows, 'settlement.close_to_paid_hours')[0].quality).not.toHaveProperty('provisional') // all lines paid: nothing censored
    const closed = build(paid(true), FRESH)
    await closed.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(find(closed.rows, 'settlement.line_first_pass_rate')[0].quality).not.toHaveProperty('provisional')
  })

  it('a run that read before a newer row was written does not put its older figure on top of it', async () => {
    const { useCase, src, clock, rows } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const unpaid = src.periodFacts
    // The line is paid and a run at 2026-11-19 05:00Z supersedes the first row.
    src.periodFacts = async () => ({ status: 'CLOSED', closed_at: CLOSED_AT, next_period_closed: true, lines: [line(PAID_AT, 500000), line(new Date('2026-11-18T03:00:00Z'))] })
    clock.now = new Date('2026-11-19T05:00:00Z')
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const before = JSON.stringify(rows)
    // Another run that started earlier (2026-11-18) and read the unpaid state gets the lock last: it writes nothing.
    src.periodFacts = unpaid
    clock.now = new Date('2026-11-18T05:00:00Z')
    const stale = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(stale!.superseded).toEqual([])
    expect(stale!.changed).toEqual([])
    expect(JSON.stringify(rows)).toBe(before)
  })

  it('stamps a superseding row with the clock just before the figure is read, so a slow run that reads a fresher source still writes it', async () => {
    const { useCase, src, clock, rows, repository } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    // Run B (starts 2026-11-19 05:00Z) reads one more paid line and supersedes.
    src.periodFacts = async () => ({ status: 'CLOSED', closed_at: CLOSED_AT, next_period_closed: true, lines: [line(PAID_AT, 500000), line(new Date('2026-11-18T03:00:00Z'))] })
    clock.now = new Date('2026-11-19T05:00:00Z')
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    // Run A started earlier (2026-11-18 05:00Z) but is slow: its clock reads 2026-11-19 06:00Z when it reads the figure, and the source has changed again.
    src.periodFacts = async () => ({ status: 'CLOSED', closed_at: CLOSED_AT, next_period_closed: true, lines: [line(PAID_AT, 500000), line(new Date('2026-11-20T03:00:00Z'))] })
    const ticks = [new Date('2026-11-18T05:00:00Z'), new Date('2026-11-19T06:00:00Z')]
    let calls = 0
    const slow = new RecordMetricObservationsUseCase(new MetricReader(src), src, repository, () => ticks[Math.min(ticks.length - 1, calls++)])
    const result = await slow.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const paid = find(rows, 'settlement.close_to_paid_hours', 'period:P1')
    expect(result!.superseded.map((x) => x.metric_id)).toContain('settlement.close_to_paid_hours')
    expect(paid).toHaveLength(3)
    expect(paid[2].as_of).toEqual(new Date('2026-11-19T06:00:00Z'))
    expect(paid[2].source_ref).toMatchObject({ read_at: '2026-11-19T06:00:00.000Z' })
  })

  it('reports a lock wait that timed out (P2028) as a busy not_stored entry of that figure, and still writes the others; any other error stops the run', async () => {
    const { useCase, repository, rows } = build({}, FRESH)
    const real = repository.appendSuperseding
    const busy = jest.spyOn(repository, 'appendSuperseding').mockImplementation(async (row, at) => {
      if (row.metric_id === 'settlement.period_total_vnd') throw new MetricFigureBusyError()
      if (row.metric_id === 'settlement.close_to_paid_hours') throw Object.assign(new Error('Transaction already closed'), { code: 'P2028' })
      return real(row, at)
    })
    const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(result!.changed).toEqual([]) // a busy figure is not a hash difference
    expect(result!.not_stored).toEqual(expect.arrayContaining([
      { metric_id: 'settlement.period_total_vnd', scope: 'period:P1', reason: 'busy' },
      { metric_id: 'settlement.close_to_paid_hours', scope: 'period:P1', reason: 'busy' },
    ]))
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ metric: 'settlement.period_total_vnd' }))
    expect(find(rows, 'settlement.period_total_vnd')).toHaveLength(0)
    expect(find(rows, 'settlement.close_to_paid_hours')).toHaveLength(0)
    expect(find(rows, 'settlement.line_first_pass_rate')).toHaveLength(1)
    expect(find(rows, 'leaf.net_kg')).toHaveLength(1)
    busy.mockImplementation(async () => { throw new Error('db down') })
    await expect(useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')).rejects.toThrow('db down')
  })

  it('incident: the same key with other figures that no supersession explains is not written, and is listed with both hashes and warned', async () => {
    const { useCase, src, rows } = build({}, FRESH)
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const stored = find(rows, 'leaf.net_kg')[0]
    src.leafBetween = async () => ({ net_kg: '80.0', amount_vnd: big(794000), tickets: 3 })
    const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(again!.changed).toEqual([{ metric_id: 'leaf.net_kg', scope_key: 'htx', stored_hash: stored.source_hash, new_hash: expect.stringMatching(/^[0-9a-f]{64}$/) }])
    expect(again!.changed[0].new_hash).not.toBe(stored.source_hash)
    expect(find(rows, 'leaf.net_kg')).toHaveLength(1)
    expect(rows).toHaveLength(13)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ metric: 'leaf.net_kg' }))
  })

  it('the daily run: yesterday, the periods closed lately, the rate whose deadline just passed; stamped as the scheduler', async () => {
    // 2026-12-01 00:20 Vietnam time: yesterday is 2026-11-30, and the period that ended on 2026-11-27 has its deadline at 00:00 today.
    const { useCase, rows } = build({}, new Date('2026-11-30T17:20:00Z'))
    const result = await useCase.executeDaily(caller(), 'synthetic', 'scheduler')
    expect(result).toMatchObject({ window: { from: '2026-11-30', to: '2026-11-30' }, as_of: '2026-11-30T17:00:00.000Z', changed: [] })
    expect(new Set(rows.map((r) => r.published_by))).toEqual(new Set(['scheduler']))
    expect(find(rows, 'leaf.net_kg')[0]).toMatchObject({ as_of: new Date('2026-11-30T17:00:00Z'), period_from: new Date('2026-11-29T17:00:00Z') })
    expect(find(rows, 'settlement.close_to_paid_hours', 'period:P1')).toHaveLength(1)
    expect(find(rows, 'payable.open_total_vnd')).toHaveLength(1)
    expect(find(rows, 'period_closed_on_time_rate')[0]).toMatchObject({ as_of: new Date('2026-11-30T17:00:00Z'), period_to: new Date('2026-11-27T17:00:00Z') })
    // A second run adds nothing.
    expect(await useCase.executeDaily(caller(), 'synthetic', 'scheduler')).toMatchObject({ inserted: 0, superseded: [], changed: [] })
    await expect(useCase.executeDaily(caller('accountant'), 'synthetic', 'scheduler')).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('refuses every role but the manager, an open, invalid or too long window, and a missing provenance, before any read', async () => {
    const { useCase, src, rows } = build()
    for (const role of ['accountant', 'officer', 'admin', undefined, ''] as unknown as MetricRole[]) {
      await expect(useCase.execute({ htxProfileId: 'htx-1', role }, WINDOW, 'synthetic', 'manager:u1')).rejects.toBeInstanceOf(ForbiddenError)
    }
    await expect(useCase.execute(caller(), { from: '2026-11-01', to: '2026-11-29' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_WINDOW_NOT_CLOSED' })
    await expect(useCase.execute(caller(), { from: '2026-11-01', to: '2026-12-30' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_WINDOW_NOT_CLOSED' })
    await expect(useCase.execute(caller(), { from: '2026-11-20', to: '2026-11-10' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_PERIOD_REQUIRED' })
    await expect(useCase.execute(caller(), { from: '2026-02-31', to: '2026-03-01' }, 'synthetic', 'm')).rejects.toBeInstanceOf(ValidationError)
    // 400 days (counting both ends) is the longest span; 401 is refused.
    await expect(useCase.execute(caller(), { from: '2025-10-06', to: '2026-11-10' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_WINDOW_TOO_LONG' })
    for (const provenance of [undefined, '', 'official'] as never[]) {
      await expect(useCase.execute(caller(), WINDOW, provenance, 'm')).rejects.toMatchObject({ code: 'METRIC_PROVENANCE_REQUIRED' })
    }
    expect(src.reads).toEqual([])
    expect(rows).toHaveLength(0)
    // Yesterday is closed; today is not.
    await expect(useCase.execute(caller(), { from: '2026-11-28', to: '2026-11-28' }, 'synthetic', 'm')).resolves.not.toBeNull()
  })

  it('writes only for the cooperative of the caller', async () => {
    const { useCase, rows } = build()
    await useCase.execute(caller('manager', 'htx-9'), WINDOW, 'synthetic', 'manager:u1')
    expect(new Set(rows.map((r) => r.htx_profile_id))).toEqual(new Set(['htx-9']))
  })

  describe('data quality (WP17-02, first part)', () => {
    /** One open item per key, as the table's partial unique index holds it. */
    function issueRepository(failing = false) {
      const items: NewDataQualityIssue[] = []
      const repository = {
        file: async (issue: NewDataQualityIssue) => {
          if (failing) throw new Error('db down')
          const key = (i: NewDataQualityIssue) => [i.htx_profile_id, i.rule_id, i.source_table, i.source_record_id].join('|')
          const open = items.findIndex((i) => key(i) === key(issue))
          if (open >= 0) return { filed: false, id: `issue-${open + 1}` }
          items.push(issue)
          return { filed: true, id: `issue-${items.length}` }
        },
      } as unknown as DataQualityIssueRepository
      return { items, repository }
    }
    const withIssues = (over: Partial<MetricSource> = {}, failing = false) => {
      const src = source(over)
      const store = memoryRepository()
      const queue = issueRepository(failing)
      return { src, ...store, ...queue, useCase: new RecordMetricObservationsUseCase(new MetricReader(src), src, store.repository, () => FRESH, queue.repository) }
    }
    // The window of the WINDOW fixture: [2026-11-01 00:00 VN, 2026-11-16 00:00 VN).
    const ID = (metric: string) => metricRecordId(metric, 1, 'htx', new Date('2026-10-31T17:00:00Z'), AS_OF)
    const brokenLeaf = { leafBetween: async () => { throw new Error('db down') } }

    it('files DQ-VAL-06 for a failed reading and still stores the others', async () => {
      const { useCase, rows, items } = withIssues(brokenLeaf)
      const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      expect(rows).toHaveLength(11)
      expect(result!.not_stored.filter((n) => n.reason === 'error')).toHaveLength(2)
      expect(result!.issues_filed).toEqual([
        { rule_id: 'DQ-VAL-06', metric_id: 'leaf.net_kg', scope: 'htx' }, { rule_id: 'DQ-VAL-06', metric_id: 'leaf.amount_vnd', scope: 'htx' },
      ])
      expect(items.map((i) => ({ rule: i.rule_id, severity: i.severity, owner: i.owner_role, table: i.source_table, record: i.source_record_id, htx: i.htx_profile_id, status: i.data_status })).sort((a, b) => (a.record < b.record ? -1 : 1))).toEqual([
        { rule: 'DQ-VAL-06', severity: 'P0_BLOCKER', owner: 'manager', table: 'core.metric_observations', record: ID('leaf.amount_vnd'), htx: 'htx-1', status: 'synthetic' },
        { rule: 'DQ-VAL-06', severity: 'P0_BLOCKER', owner: 'manager', table: 'core.metric_observations', record: ID('leaf.net_kg'), htx: 'htx-1', status: 'synthetic' },
      ])
      // Replaying the same window while the source is still down files nothing new.
      const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      expect(again!.issues_filed).toEqual([])
      expect(items).toHaveLength(2)
    })

    it('files DQ-VAL-07 for a changed key and writes no row', async () => {
      let kg = '79.4'
      const { useCase, rows, items } = withIssues({ leafBetween: async () => ({ net_kg: kg, amount_vnd: big(794000), tickets: 3 }) })
      await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      const stored = JSON.stringify(rows)
      kg = '80.0'
      const second = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      expect(second!.changed).toHaveLength(1)
      expect(second!.issues_filed).toEqual([{ rule_id: 'DQ-VAL-07', metric_id: 'leaf.net_kg', scope: 'htx' }])
      expect(JSON.stringify(rows)).toBe(stored)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({ rule_id: 'DQ-VAL-07', source_record_id: ID('leaf.net_kg'), detail: { stored_hash: expect.any(String), new_hash: expect.any(String) } })
      expect((items[0].detail as { stored_hash: string }).stored_hash).not.toBe((items[0].detail as { new_hash: string }).new_hash)
      // The same change again: the item is already open.
      expect((await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1'))!.issues_filed).toEqual([])
      expect(items).toHaveLength(1)
    })

    it('a failure to file is logged and never fails the run or changes what is stored', async () => {
      const { useCase, rows } = withIssues(brokenLeaf, true)
      const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      expect(result!.issues_filed).toEqual([])
      expect(result!.not_stored.filter((n) => n.reason === 'error')).toHaveLength(2)
      expect(rows).toHaveLength(11)
      expect(logger.error).toHaveBeenCalledWith('Data quality issue not filed', expect.objectContaining({ rule: 'DQ-VAL-06', metric: 'leaf.net_kg' }))
    })

    it('without an issue repository the run is as before and issues_filed is empty', async () => {
      const { useCase, rows } = build(brokenLeaf, FRESH)
      const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
      expect(result!.issues_filed).toEqual([])
      expect(rows).toHaveLength(11)
    })

    it('stores no tea figure for a cooperative without tea-core: pack_not_enabled, ai rate still stored', async () => {
      const { useCase, rows, src } = build({}, FRESH)
      const result = await useCase.execute({ ...caller(), packs: [] }, WINDOW, 'synthetic', 'manager:u1')
      expect(rows.map((r) => r.metric_id)).toEqual(['ai.proposal_approval_rate', 'ai.proposal_approval_rate', 'ai.execution_success_rate', 'ai.cost_per_outcome'])
      expect(result).toMatchObject({ inserted: 4 })
      expect(result!.not_stored.every((n) => n.reason === 'pack_not_enabled')).toBe(true)
      expect(result!.not_stored).toHaveLength(10)
      // No tea figure is read for it (the lists of periods are still read, to know which exist; no figure of them is stored).
      expect(src.reads.some((r) => /^(leafBetween|ticketCounts|closedUnpaidVnd|openPayableInputs|periodLines|periodFacts)/.test(r))).toBe(false)
    })

    it('two changed figures of one metric on two different days file two items, the same one replayed files one', async () => {
      let kg = '79.4'
      const { useCase, items } = withIssues({ leafBetween: async () => ({ net_kg: kg, amount_vnd: big(794000), tickets: 3 }) })
      const days = [{ from: '2026-11-10', to: '2026-11-10' }, { from: '2026-11-11', to: '2026-11-11' }]
      for (const day of days) await useCase.execute(caller(), day, 'synthetic', 'manager:u1')
      kg = '80.0'
      for (const day of days) await useCase.execute(caller(), day, 'synthetic', 'manager:u1')
      const kgItems = items.filter((i) => i.source_record_id.startsWith('leaf.net_kg@1|htx|'))
      expect(kgItems.map((i) => i.source_record_id)).toEqual([
        'leaf.net_kg@1|htx|2026-11-09T17:00:00.000Z/2026-11-10T17:00:00.000Z', 'leaf.net_kg@1|htx|2026-11-10T17:00:00.000Z/2026-11-11T17:00:00.000Z',
      ])
      for (const day of days) await useCase.execute(caller(), day, 'synthetic', 'manager:u1') // replayed: nothing new
      expect(items.filter((i) => i.source_record_id.startsWith('leaf.net_kg@1|htx|'))).toHaveLength(2)
    })

    it('unknown packs (null) read as tea, as before', async () => {
      for (const packs of [null, undefined, ['tea-core']]) {
        const { useCase, rows } = build({}, FRESH)
        const result = await useCase.execute({ ...caller(), packs }, WINDOW, 'synthetic', 'manager:u1')
        expect(result).toMatchObject({ inserted: 13, existing: 0 })
        expect(rows).toHaveLength(13)
      }
    })
  })
})

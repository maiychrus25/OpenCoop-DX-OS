// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { KNOWN_AGENTS } from '@/domain/agent/proposal'
import { MIN_AGENT_DECISIONS, type MetricRole } from '@/domain/metrics/catalog'
import type { MetricSource, PeriodClosing, PeriodFacts } from '@/domain/metrics/ports/MetricSource'
import { MetricReader } from '@/application/metrics/MetricReader'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

const big = (n: number) => BigInt(n)
const AS_OF = new Date('2026-11-29T17:00:00Z')
const DAY = { from: '2026-11-20', to: '2026-11-20' }

function fakeSource(over: Partial<MetricSource> = {}): MetricSource & { calls: string[] } {
  const calls: string[] = []
  const note = <T,>(name: string, value: T) => (...args: unknown[]) => { calls.push(`${name}:${JSON.stringify(args, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`); return Promise.resolve(value) }
  return {
    calls,
    leafBetween: note('leafBetween', { net_kg: '79.4', amount_vnd: big(794000), tickets: 3 }),
    ticketCounts: note('ticketCounts', { voided: 1, total: 7 }),
    closedUnpaidVnd: note('closedUnpaidVnd', big(1000000)),
    openPayableInputs: note('openPayableInputs', {
      closedUnpaidVnd: big(1000000),
      households: [
        { leafVnd: big(300000), advancesVnd: big(0), outstandingVnd: big(-100000) },
        { leafVnd: big(20000), advancesVnd: big(70000), outstandingVnd: big(0) },
      ],
    }),
    periodLines: note('periodLines', { period_id: 'p-1', status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-10', total_vnd: big(1800000), paid_vnd: big(800000) }),
    periodFacts: note('periodFacts', { status: 'CLOSED' as const, closed_at: new Date('2026-11-16T03:00:00Z'), next_period_closed: true, lines: [] as PeriodFacts['lines'] }),
    periodsEnding: note('periodsEnding', [] as PeriodClosing[]),
    periodsClosedSince: note('periodsClosedSince', [] as PeriodClosing[]),
    agentEnabled: note('agentEnabled', true),
    humanDecisions: note('humanDecisions', { decided: 6, approved: 4 }),
    agentDecisions: note('agentDecisions', { decided: 12, approved: 9 }),
    agentExecutions: note('agentExecutions', { run: 8, ok: 5 }),
    agentCostAndOutcomes: note('agentCostAndOutcomes', { costUsd: '2.0000', unknownCostRuns: 0, achieved: 3 }),
    ...over,
  }
}

const as = (role: MetricRole, htxProfileId = 'htx-1') => ({ htxProfileId, role })

describe('MetricReader', () => {
  it('reads weight and money of a Vietnam-day window, live and unpublished', async () => {
    const source = fakeSource()
    const reader = new MetricReader(source)
    const kg = await reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, 'synthetic')
    const vnd = await reader.read(as('accountant'), 'leaf.amount_vnd', 1, 'htx', DAY, AS_OF, 'synthetic')
    expect(kg).toMatchObject({ metric_id: 'leaf.net_kg', version: 1, state: 'ok', value: '79.4', published: false, as_of: AS_OF.toISOString(), quality: { rows: 3 } })
    expect(vnd).toMatchObject({ state: 'ok', value: '794000', published: false })
    // [00:00 VN of the first day, 00:00 VN of the day after the last): 2026-11-19T17:00Z to 2026-11-20T17:00Z.
    expect(source.calls[0]).toBe('leafBetween:["htx-1","2026-11-19T17:00:00.000Z","2026-11-20T17:00:00.000Z"]')
  })

  it('lets the officer read weight and void rate, and refuses every money metric before it touches the source', async () => {
    const source = fakeSource()
    const reader = new MetricReader(source)
    await expect(reader.read(as('officer'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, 'synthetic')).resolves.toMatchObject({ state: 'ok' })
    await expect(reader.read(as('officer'), 'ticket.void_rate', 1, 'htx', DAY, AS_OF, 'synthetic')).resolves.toMatchObject({ state: 'ok' })
    source.calls.length = 0
    for (const id of ['leaf.amount_vnd', 'payable.closed_unpaid_vnd', 'payable.open_total_vnd', 'settlement.period_total_vnd', 'northstar.settlement_line_ok_rate']) {
      await expect(reader.read(as('officer'), id, 1, 'htx', DAY, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ForbiddenError)
    }
    expect(source.calls).toEqual([])
  })

  it('refuses a role the catalog does not know, and the accountant what is only for the manager', async () => {
    const reader = new MetricReader(fakeSource())
    await expect(reader.read(as('admin' as MetricRole), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reader.read(as('accountant'), 'northstar.settlement_line_ok_rate', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(reader.read(as('accountant'), 'ai.proposal_approval_rate', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('does not know a version that was never defined, and does not compute a deprecated legacy formula', async () => {
    const reader = new MetricReader(fakeSource())
    await expect(reader.read(as('manager'), 'leaf.net_kg', 2, 'htx', DAY, AS_OF, 'synthetic')).rejects.toBeInstanceOf(NotFoundError)
    await expect(reader.read(as('manager'), 'nope', 1, 'htx', DAY, AS_OF, 'synthetic')).rejects.toBeInstanceOf(NotFoundError)
    await expect(reader.read(as('manager'), 'payable.board_sum_legacy', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
    await expect(reader.read(as('manager'), 'ai.proposal_reject_rate_legacy', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
  })

  describe('the four readers of WP16-03', () => {
    const closedAt = new Date('2026-11-16T03:00:00Z')
    const line = (over: Partial<PeriodFacts['lines'][number]> = {}) => ({ leaf_net_kg: '10.0', payable_vnd: big(500000), paid_at: new Date('2026-11-17T03:00:00Z'), voided_in_window: false, adjusted_after_close: false, ...over })
    const read = (source: MetricSource, role: MetricRole, id: string, scope: string, period: { from: string; to: string } | null = null) => new MetricReader(source).read(as(role), id, 1, scope, period, AS_OF, 'synthetic')

    it('settlement.close_to_paid_hours gives the median in hours with the p90, the paid count and the censored lines', async () => {
      const source = fakeSource({ periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: true, lines: [line(), line({ paid_at: new Date('2026-11-16T09:00:00Z') }), line({ paid_at: null })] }) })
      expect(await read(source, 'accountant', 'settlement.close_to_paid_hours', 'period:P1')).toMatchObject({ state: 'ok', value: '15.0', detail: { p90: '22.2' }, quality: { paid_lines: 2, censored: 1 }, data_status: 'synthetic' })
    })

    it('settlement.close_to_paid_hours and line_first_pass_rate are missing for a draft period and for one with nothing paid or no leaf', async () => {
      const draft = fakeSource({ periodFacts: async () => ({ status: 'DRAFT', closed_at: null, next_period_closed: false, lines: [line()] }) })
      for (const id of ['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate']) {
        expect(await read(draft, 'manager', id, 'period:P2')).toMatchObject({ state: 'missing', value: null, data_status: 'insufficient_evidence' })
      }
      const unpaid = fakeSource({ periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: true, lines: [line({ paid_at: null })] }) })
      expect(await read(unpaid, 'manager', 'settlement.close_to_paid_hours', 'period:P1')).toMatchObject({ state: 'missing', value: null, quality: { censored: 1 } })
      const noLeaf = fakeSource({ periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: true, lines: [line({ leaf_net_kg: '0.0' })] }) })
      expect(await read(noLeaf, 'manager', 'settlement.line_first_pass_rate', 'period:P1')).toMatchObject({ state: 'missing', value: null })
    })

    it('settlement.line_first_pass_rate says condition (c) is still open while no later period of the cooperative is closed', async () => {
      const facts = (next: boolean) => fakeSource({ periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: next, lines: [line()] }) })
      expect(await read(facts(false), 'manager', 'settlement.line_first_pass_rate', 'period:P1')).toMatchObject({ quality: { adjustments_open: true } })
      expect(await read(facts(true), 'manager', 'settlement.line_first_pass_rate', 'period:P1')).toMatchObject({ quality: { adjustments_open: false } })
    })

    it('settlement.line_first_pass_rate gives passed over lines with the failed conditions', async () => {
      const source = fakeSource({ periodFacts: async () => ({ status: 'CLOSED', closed_at: closedAt, next_period_closed: true, lines: [line(), line({ voided_in_window: true }), line({ adjusted_after_close: true }), line({ paid_at: null })] }) })
      expect(await read(source, 'manager', 'settlement.line_first_pass_rate', 'period:P1')).toMatchObject({ state: 'ok', value: '0.2500', numerator: '1', denominator: '4', detail: { failed_by: { b: 1, c: 1, d: 1 }, zero_payable_lines: 0 } })
    })

    it('both settlement readers need a period scope, find a missing period as not found, and refuse the officer before any read', async () => {
      const source = fakeSource()
      for (const id of ['settlement.close_to_paid_hours', 'settlement.line_first_pass_rate']) {
        await expect(read(source, 'manager', id, 'htx')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
        await expect(read(source, 'officer', id, 'period:P1')).rejects.toBeInstanceOf(ForbiddenError)
        await expect(read(fakeSource({ periodFacts: async () => null }), 'manager', id, 'period:OTHER')).rejects.toBeInstanceOf(NotFoundError)
      }
      expect(source.calls.filter((c) => c.startsWith('periodFacts'))).toEqual([])
    })

    it('ai.proposal_approval_rate is approved over decided by a person in the 28 days before as_of, for the manager only', async () => {
      const source = fakeSource()
      expect(await read(source, 'manager', 'ai.proposal_approval_rate', 'htx')).toMatchObject({ state: 'ok', value: '0.6667', numerator: '4', denominator: '6' })
      // 28 days back from 2026-11-29T17:00Z and not a day more.
      expect(source.calls.find((c) => c.startsWith('humanDecisions'))).toBe('humanDecisions:["htx-1","2026-11-01T17:00:00.000Z","2026-11-29T17:00:00.000Z"]')
      expect(await read(fakeSource({ humanDecisions: async () => ({ decided: 0, approved: 0 }) }), 'manager', 'ai.proposal_approval_rate', 'htx')).toMatchObject({ state: 'missing', value: null, data_status: 'insufficient_evidence' })
      expect(await read(fakeSource({ humanDecisions: async () => ({ decided: 3, approved: 0 }) }), 'manager', 'ai.proposal_approval_rate', 'htx')).toMatchObject({ state: 'ok', value: '0.0000' })
      // A cooperative with no agent switched on has no approval rate to show: not applicable, which is not the same as missing.
      expect(await read(fakeSource({ agentEnabled: async () => false }), 'manager', 'ai.proposal_approval_rate', 'htx')).toMatchObject({ state: 'na', value: null })
      await expect(read(source, 'manager', 'ai.proposal_approval_rate', 'agent:journal/label:daily')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
    })

    it('period_closed_on_time_rate counts the periods ending in the window, and needs a real window and the htx scope', async () => {
      const periods: PeriodClosing[] = [
        { code: 'P1', date_to: '2026-11-15', status: 'CLOSED', closed_at: closedAt },
        { code: 'P2', date_to: '2026-11-15', status: 'CLOSED', closed_at: new Date('2026-11-25T00:00:00Z') },
      ]
      const source = fakeSource({ periodsEnding: async () => periods })
      expect(await read(source, 'accountant', 'period_closed_on_time_rate', 'htx', { from: '2026-11-01', to: '2026-11-30' })).toMatchObject({ state: 'ok', value: '0.5000', numerator: '1', denominator: '2', detail: { late_closed: 1, open_overdue: 0, days: 3 } })
      await expect(read(source, 'manager', 'period_closed_on_time_rate', 'htx', null)).rejects.toMatchObject({ code: 'METRIC_PERIOD_REQUIRED' })
      await expect(read(source, 'manager', 'period_closed_on_time_rate', 'period:P1', DAY)).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
      await expect(read(source, 'officer', 'period_closed_on_time_rate', 'htx', DAY)).rejects.toBeInstanceOf(ForbiddenError)
      expect(await read(fakeSource(), 'manager', 'period_closed_on_time_rate', 'htx', DAY)).toMatchObject({ state: 'missing', value: null })
    })
  })

  it('needs a real window for a windowed metric, and only the htx scope', async () => {
    const reader = new MetricReader(fakeSource())
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_PERIOD_REQUIRED' })
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', { from: '2026-11-21', to: '2026-11-20' }, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ValidationError)
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', { from: '2026-02-31', to: '2026-03-01' }, AS_OF, 'synthetic')).rejects.toBeInstanceOf(ValidationError)
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'household:h1', DAY, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
    await expect(reader.read(as('manager'), 'payable.open_total_vnd', 1, 'household:h1', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
  })

  it('gives the void rate with its counts, and missing (not 0) when no ticket was weighed', async () => {
    const some = await new MetricReader(fakeSource()).read(as('manager'), 'ticket.void_rate', 1, 'htx', DAY, AS_OF, 'synthetic')
    expect(some).toMatchObject({ state: 'ok', value: '0.1429', numerator: '1', denominator: '7' })
    const none = await new MetricReader(fakeSource({ ticketCounts: async () => ({ voided: 0, total: 0 }) })).read(as('manager'), 'ticket.void_rate', 1, 'htx', DAY, AS_OF, 'synthetic')
    expect(none).toMatchObject({ state: 'missing', value: null })
  })

  it('gives payable.open_total_vnd with parts that add up to it, asking the Vietnam day of as_of', async () => {
    const source = fakeSource()
    const r = await new MetricReader(source).read(as('accountant'), 'payable.open_total_vnd', 1, 'htx', null, AS_OF, 'synthetic')
    // closed 1.000.000; H-a: 300.000 - 100.000 debt = 200.000; H-b: 20.000 - 70.000 = -50.000 lifted to 0.
    expect(r).toMatchObject({ state: 'ok', value: '1200000', quality: { households: 2 } })
    expect(r.detail).toEqual({ closed_unpaid: '1000000', open_leaf: '320000', open_advances: '-70000', carried_balance: '-100000', floor_adjustment: '50000' })
    expect(source.calls).toEqual(['openPayableInputs:["htx-1","2026-11-29"]']) // as_of 2026-11-30 00:00 VN ends the day 2026-11-29 (half-open window); one call: the closed lines and the open slips come from one snapshot
  })

  it('reads the closed unpaid lines, and a closed period with its paid and unpaid share', async () => {
    const reader = new MetricReader(fakeSource())
    await expect(reader.read(as('manager'), 'payable.closed_unpaid_vnd', 1, 'htx', null, AS_OF, 'synthetic')).resolves.toMatchObject({ value: '1000000' })
    const period = await reader.read(as('manager'), 'settlement.period_total_vnd', 1, 'period:P1', null, AS_OF, 'synthetic')
    expect(period).toMatchObject({ state: 'ok', value: '1800000', detail: { paid: '800000', unpaid: '1000000' } })
  })

  it('finds a period of another cooperative as not found, and a draft period as missing', async () => {
    await expect(new MetricReader(fakeSource({ periodLines: async () => null })).read(as('manager'), 'settlement.period_total_vnd', 1, 'period:OTHER', null, AS_OF, 'synthetic')).rejects.toBeInstanceOf(NotFoundError)
    const draft = await new MetricReader(fakeSource({ periodLines: async () => ({ period_id: 'p-2', status: 'DRAFT', date_from: '2026-11-21', date_to: '2026-11-22', total_vnd: big(0), paid_vnd: big(0) }) })).read(as('manager'), 'settlement.period_total_vnd', 1, 'period:P2', null, AS_OF, 'synthetic')
    expect(draft).toMatchObject({ state: 'missing', value: null })
    await expect(new MetricReader(fakeSource()).read(as('manager'), 'settlement.period_total_vnd', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
  })

  it('asks the source with the tenant of the caller and no other', async () => {
    const source = fakeSource()
    await new MetricReader(source).read(as('manager', 'htx-9'), 'payable.closed_unpaid_vnd', 1, 'htx', null, AS_OF, 'synthetic')
    expect(source.calls).toEqual(['closedUnpaidVnd:["htx-9"]'])
  })

  it('turns a source failure into state error with no value, never 0', async () => {
    const reader = new MetricReader(fakeSource({ leafBetween: () => Promise.reject(new Error('connection lost')) }))
    const r = await reader.read(as('manager'), 'leaf.amount_vnd', 1, 'htx', DAY, AS_OF, 'synthetic')
    expect(r).toMatchObject({ state: 'error', value: null, numerator: null, quality: { error: 'SOURCE_ERROR' }, published: false })
  })

  it('reads the north star as na, with no value', async () => {
    const r = await new MetricReader(fakeSource()).read(as('manager'), 'northstar.settlement_line_ok_rate', 1, 'htx', null, AS_OF, 'synthetic')
    expect(r).toMatchObject({ state: 'na', value: null, quality: { reason: 'D_ext missing' }, data_status: 'insufficient_evidence' })
  })

  it('stamps the provenance of the caller on an ok reading, and says insufficient_evidence when it is missing, na or failed', async () => {
    for (const provenance of ['real', 'synthetic'] as const) {
      const ok = await new MetricReader(fakeSource()).read(as('manager'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, provenance)
      expect(ok.data_status).toBe(provenance)
    }
    const none = await new MetricReader(fakeSource({ ticketCounts: async () => ({ voided: 0, total: 0 }) })).read(as('manager'), 'ticket.void_rate', 1, 'htx', DAY, AS_OF, 'real')
    expect(none.data_status).toBe('insufficient_evidence')
    const failed = await new MetricReader(fakeSource({ leafBetween: () => Promise.reject(new Error('x')) })).read(as('manager'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, 'real')
    expect(failed.data_status).toBe('insufficient_evidence')
    const na = await new MetricReader(fakeSource()).read(as('manager'), 'northstar.settlement_line_ok_rate', 1, 'htx', null, AS_OF, 'real')
    expect(na.data_status).toBe('insufficient_evidence')
  })

  it('has no default provenance: a call without a valid one is refused before anything is read', async () => {
    const source = fakeSource()
    const reader = new MetricReader(source)
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, undefined as never)).rejects.toMatchObject({ code: 'METRIC_PROVENANCE_REQUIRED' })
    await expect(reader.read(as('manager'), 'leaf.net_kg', 1, 'htx', DAY, AS_OF, 'official' as never)).rejects.toMatchObject({ code: 'METRIC_PROVENANCE_REQUIRED' })
    expect(source.calls).toEqual([])
  })
})

describe('MetricReader: the agent outcome figures (Wave 5 S7, shadow only)', () => {
  const read = (source: MetricSource, id: string, version: number, scope = 'htx', role: MetricRole = 'manager') =>
    new MetricReader(source).read(as(role), id, version, scope, null, AS_OF, 'synthetic')

  // Product change that turns this red: version 2 counts a person's draft (the user origin) again, or version 1 starts reading the agent-only set.
  it('approval v2 ignores user drafts', async () => {
    const source = fakeSource({ humanDecisions: async () => ({ decided: 40, approved: 40 }), agentDecisions: async () => ({ decided: 12, approved: 9 }) })
    expect(await read(source, 'ai.proposal_approval_rate', 2)).toMatchObject({ version: 2, state: 'ok', value: '0.7500', numerator: '9', denominator: '12' })
    expect(await read(source, 'ai.proposal_approval_rate', 1)).toMatchObject({ version: 1, state: 'ok', value: '1.0000', denominator: '40' })
  })

  // Product change that turns this red: the minimum of decisions is dropped or lowered, or a thin sample is shown as a rate.
  it('approval v2 is missing below the minimum of decisions, with the count and the threshold in the detail, and na with no agent enabled', async () => {
    const thin = await read(fakeSource({ agentDecisions: async () => ({ decided: MIN_AGENT_DECISIONS - 1, approved: 9 }) }), 'ai.proposal_approval_rate', 2)
    expect(thin).toMatchObject({ state: 'missing', value: null, data_status: 'insufficient_evidence', quality: { reason: 'below_minimum_decisions' }, detail: { decisions: 9, threshold: 10 } })
    expect(await read(fakeSource({ agentDecisions: async () => ({ decided: 10, approved: 0 }) }), 'ai.proposal_approval_rate', 2)).toMatchObject({ state: 'ok', value: '0.0000' })
    expect(await read(fakeSource({ agentEnabled: async () => false }), 'ai.proposal_approval_rate', 2)).toMatchObject({ state: 'na', value: null })
    await expect(read(fakeSource(), 'ai.proposal_approval_rate', 2, 'agent:A1')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
  })

  // Product change that turns this red: a failed, stale or expired execution is left out of the denominator, or counted in the numerator.
  it('a failed execution never raises success', async () => {
    const source = fakeSource({ agentExecutions: async () => ({ run: 8, ok: 5 }) })
    expect(await read(source, 'ai.execution_success_rate', 1)).toMatchObject({ state: 'ok', value: '0.6250', numerator: '5', denominator: '8' })
    expect(await read(fakeSource({ agentExecutions: async () => ({ run: 4, ok: 0 }) }), 'ai.execution_success_rate', 1)).toMatchObject({ state: 'ok', value: '0.0000' })
    // Nothing reached execution: missing, never 0 and never 1.
    expect(await read(fakeSource({ agentExecutions: async () => ({ run: 0, ok: 0 }) }), 'ai.execution_success_rate', 1)).toMatchObject({ state: 'missing', value: null })
    expect(await read(fakeSource({ agentEnabled: async () => false }), 'ai.execution_success_rate', 1)).toMatchObject({ state: 'na' })
  })

  // Product change that turns this red: an unpriced run is summed as 0 and a cost per outcome is shown anyway.
  it('cost per outcome is unknown with an unpriced run', async () => {
    const source = fakeSource({ agentCostAndOutcomes: async () => ({ costUsd: '5.0000', unknownCostRuns: 1, achieved: 4 }) })
    const r = await read(source, 'ai.cost_per_outcome', 1)
    expect(r).toMatchObject({ state: 'missing', value: null, data_status: 'insufficient_evidence', quality: { reason: 'unpriced_model', unknown_cost_runs: 1 }, detail: { infra_cost: 'not_included', unknown_cost_runs: 1 } })
  })

  // Product change that turns this red: a division by zero, or a cost per outcome of 0, when nothing was achieved.
  it('null with wasted spend when nothing is achieved', async () => {
    const r = await read(fakeSource({ agentCostAndOutcomes: async () => ({ costUsd: '3.2500', unknownCostRuns: 0, achieved: 0 }) }), 'ai.cost_per_outcome', 1)
    expect(r).toMatchObject({ state: 'missing', value: null, quality: { reason: 'nothing_achieved' }, detail: { infra_cost: 'not_included', wasted_spend_usd: '3.2500' } })
  })

  // Product change that turns this red: the figure changes its unit or rounding, takes another scope, or is shown to a role other than the manager.
  it('cost per outcome is dollars with four decimals per achieved outcome, for the cooperative or one agent, for the manager only', async () => {
    const asked: string[] = []
    const source = fakeSource({ agentCostAndOutcomes: async (_h, scope) => { asked.push(scope); return { costUsd: '1.0000', unknownCostRuns: 0, achieved: 3 } } })
    expect(await read(source, 'ai.cost_per_outcome', 1)).toMatchObject({ state: 'ok', value: '0.3333', detail: { infra_cost: 'not_included', cost_usd: '1.0000', achieved: 3 } })
    expect(await read(source, 'ai.cost_per_outcome', 1, 'agent:field-watch')).toMatchObject({ state: 'ok', value: '0.3333' })
    expect(asked).toEqual(['htx', 'agent:field-watch'])
    for (const bad of ['agent:', 'agent:a b', 'period:P1', 'agent:x;drop', 'agent:nobody', 'agent:Field-Watch', 'agent:app:demo']) await expect(read(source, 'ai.cost_per_outcome', 1, bad)).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
    for (const role of ['accountant', 'officer'] as const) await expect(read(source, 'ai.cost_per_outcome', 1, 'htx', role)).rejects.toBeInstanceOf(ForbiddenError)
  })

  // Product change that turns this red: a cooperative with no agent gets a daily "nothing achieved, wasted 0" cost figure instead of not applicable.
  it('cost per outcome is not applicable for a cooperative with no agent enabled, and asks the source nothing', async () => {
    const source = fakeSource({ agentEnabled: async () => false })
    expect(await read(source, 'ai.cost_per_outcome', 1)).toMatchObject({ state: 'na', value: null, data_status: 'insufficient_evidence', quality: { reason: 'no agent enabled' } })
    expect(source.calls.some((c) => c.startsWith('agentCostAndOutcomes'))).toBe(false)
  })

  // Product change that turns this red: an agent scope outside the built-in list (or in another case) is read, or a built-in one stops being readable.
  it('the agent scope accepts only the built-in agents, in their stored case', async () => {
    const source = fakeSource({ agentCostAndOutcomes: async () => ({ costUsd: '1.0000', unknownCostRuns: 0, achieved: 1 }) })
    for (const name of KNOWN_AGENTS) expect(await read(source, 'ai.cost_per_outcome', 1, `agent:${name}`)).toMatchObject({ state: 'ok' })
    await expect(read(source, 'ai.cost_per_outcome', 1, 'agent:ASSISTANT')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import type { MetricRole } from '@/domain/metrics/catalog'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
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
    periodLines: note('periodLines', { status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-10', total_vnd: big(1800000), paid_vnd: big(800000) }),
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
    await expect(reader.read(as('manager'), 'ai.proposal_approval_rate', 1, 'htx', null, AS_OF, 'synthetic')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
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
    expect(source.calls).toEqual(['openPayableInputs:["htx-1","2026-11-30"]']) // one call: the closed lines and the open slips come from one snapshot
  })

  it('reads the closed unpaid lines, and a closed period with its paid and unpaid share', async () => {
    const reader = new MetricReader(fakeSource())
    await expect(reader.read(as('manager'), 'payable.closed_unpaid_vnd', 1, 'htx', null, AS_OF, 'synthetic')).resolves.toMatchObject({ value: '1000000' })
    const period = await reader.read(as('manager'), 'settlement.period_total_vnd', 1, 'period:P1', null, AS_OF, 'synthetic')
    expect(period).toMatchObject({ state: 'ok', value: '1800000', detail: { paid: '800000', unpaid: '1000000' } })
  })

  it('finds a period of another cooperative as not found, and a draft period as missing', async () => {
    await expect(new MetricReader(fakeSource({ periodLines: async () => null })).read(as('manager'), 'settlement.period_total_vnd', 1, 'period:OTHER', null, AS_OF, 'synthetic')).rejects.toBeInstanceOf(NotFoundError)
    const draft = await new MetricReader(fakeSource({ periodLines: async () => ({ status: 'DRAFT', date_from: '2026-11-21', date_to: '2026-11-22', total_vnd: big(0), paid_vnd: big(0) }) })).read(as('manager'), 'settlement.period_total_vnd', 1, 'period:P2', null, AS_OF, 'synthetic')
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

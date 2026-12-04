// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, ValidationError } from '@/domain/errors'
import type { MetricRole } from '@/domain/metrics/catalog'
import type { MetricObservationRepository, NewMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { MetricReader } from '@/application/metrics/MetricReader'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

const big = (n: number) => BigInt(n)
// 2026-11-29 12:00 in Vietnam; the window is the period P1, 2026-11-01 to 2026-11-15, closed on 2026-11-16 10:00 VN.
const NOW = new Date('2026-11-29T05:00:00Z')
const WINDOW = { from: '2026-11-01', to: '2026-11-15' }
const CLOSED_AT = new Date('2026-11-16T03:00:00Z')

function source(over: Partial<MetricSource> = {}): MetricSource & { reads: string[] } {
  const reads: string[] = []
  const seen = <T,>(name: string, value: T) => (...args: unknown[]) => { reads.push(`${name}:${args.length}`); return Promise.resolve(value) }
  return {
    reads,
    leafBetween: seen('leafBetween', { net_kg: '79.4', amount_vnd: big(794000), tickets: 3 }),
    ticketCounts: seen('ticketCounts', { voided: 1, total: 7 }),
    closedUnpaidVnd: seen('closedUnpaidVnd', big(1000000)),
    openPayableInputs: seen('openPayableInputs', { closedUnpaidVnd: big(1000000), households: [{ leafVnd: big(300000), advancesVnd: big(0), outstandingVnd: big(0) }] }),
    periodLines: seen('periodLines', { period_id: 'p-1', status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-15', total_vnd: big(1800000), paid_vnd: big(800000) }),
    periodFacts: seen('periodFacts', {
      status: 'CLOSED' as const,
      closed_at: CLOSED_AT,
      lines: [
        { leaf_net_kg: '10.0', payable_vnd: big(500000), paid_at: new Date('2026-11-17T03:00:00Z'), voided_in_window: false, adjusted_after_close: false },
        { leaf_net_kg: '10.0', payable_vnd: big(300000), paid_at: null, voided_in_window: false, adjusted_after_close: false },
      ],
    }),
    periodsEnding: seen('periodsEnding', [{ code: 'P1', date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: CLOSED_AT }]),
    humanDecisions: seen('humanDecisions', { decided: 6, approved: 4 }),
    ...over,
  }
}

/** The unique key of the table, so a second run of the same figures adds nothing, as `ON CONFLICT DO NOTHING` does. */
function memoryRepository() {
  const rows = new Map<string, NewMetricObservation>()
  const repository: MetricObservationRepository = {
    appendIfAbsent: async (row) => {
      const key = [row.htx_profile_id, row.metric_id, row.version, row.scope_key, row.period_from.toISOString(), row.period_to.toISOString(), row.as_of.toISOString()].join('|')
      if (rows.has(key)) return false
      rows.set(key, row)
      return true
    },
    forPeriod: async () => [],
  }
  return { rows, repository }
}

const caller = (role: MetricRole = 'manager', htxProfileId = 'htx-1') => ({ htxProfileId, role })
const before = process.env.DXOS_METRIC_SHADOW

describe('RecordMetricObservationsUseCase', () => {
  const build = (over: Partial<MetricSource> = {}, now = NOW) => {
    const src = source(over)
    const store = memoryRepository()
    return { src, ...store, useCase: new RecordMetricObservationsUseCase(new MetricReader(src), src, store.repository, () => now) }
  }
  beforeEach(() => { process.env.DXOS_METRIC_SHADOW = '1' })
  afterEach(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

  it('does nothing while the shadow flag is off: no read, no row', async () => {
    delete process.env.DXOS_METRIC_SHADOW
    const { useCase, src, rows } = build()
    expect(await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')).toBeNull()
    expect(src.reads).toEqual([])
    expect(rows.size).toBe(0)
  })

  it('appends one row per active figure: the window ones, the two instants, the 28-day one and the three of the closed period', async () => {
    const { useCase, rows } = build()
    const result = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(result).toMatchObject({ inserted: 10, existing: 0, window: WINDOW, as_of: '2026-11-15T16:59:59.999Z' })
    // The north star has no external ledger count: nothing to store, and it is said so rather than silently dropped.
    expect(result!.not_stored).toEqual([{ metric_id: 'northstar.settlement_line_ok_rate', scope: 'period:P1', reason: 'na' }])
    expect(Array.from(rows.values()).map((r) => `${r.metric_id}@${r.version} ${r.scope_key}`).sort()).toEqual([
      'ai.proposal_approval_rate@1 htx', 'leaf.amount_vnd@1 htx', 'leaf.net_kg@1 htx', 'payable.closed_unpaid_vnd@1 htx', 'payable.open_total_vnd@1 htx',
      'period_closed_on_time_rate@1 htx', 'settlement.close_to_paid_hours@1 period:P1', 'settlement.line_first_pass_rate@1 period:P1', 'settlement.period_total_vnd@1 period:P1', 'ticket.void_rate@1 htx',
    ])
    // Never a deprecated formula.
    expect(Array.from(rows.values()).some((r) => r.metric_id.endsWith('_legacy'))).toBe(false)
  })

  it('stores every mandatory field: value, unit through the definition, window, method version, source, data status and provenance', async () => {
    const { useCase, rows } = build()
    await useCase.execute(caller(), WINDOW, 'real', 'manager:u1')
    const kg = Array.from(rows.values()).find((r) => r.metric_id === 'leaf.net_kg')!
    expect(kg).toMatchObject({
      htx_profile_id: 'htx-1', version: 1, scope_key: 'htx', value: '79.4', state: 'ok', data_status: 'real', published_by: 'manager:u1',
      period_from: new Date('2026-10-31T17:00:00Z'), period_to: new Date('2026-11-15T17:00:00Z'), as_of: new Date('2026-11-15T16:59:59.999Z'),
      source_ref: { reader: 'MetricReader', formula_ref: 'leaf.net_kg@1', read_at: NOW.toISOString() },
    })
    expect(kg.source_hash).toMatch(/^[0-9a-f]{64}$/)
    const rate = Array.from(rows.values()).find((r) => r.metric_id === 'ticket.void_rate')!
    expect(rate).toMatchObject({ value: '0.1429', numerator: '1', denominator: '7' })
    // A settlement figure is keyed by its period and closing, whatever window found it.
    const paid = Array.from(rows.values()).find((r) => r.metric_id === 'settlement.close_to_paid_hours')!
    expect(paid).toMatchObject({ scope_key: 'period:P1', as_of: CLOSED_AT, value: '24.0' })
  })

  it('is idempotent: a second run adds nothing and leaves the first rows as they were', async () => {
    const { useCase, rows } = build()
    await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    const first = JSON.stringify(Array.from(rows.values()))
    const again = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u2')
    expect(again).toMatchObject({ inserted: 0, existing: 10 })
    expect(rows.size).toBe(10)
    expect(JSON.stringify(Array.from(rows.values()))).toBe(first)
  })

  it('stores a reading with no data as insufficient evidence with a null value, never 0', async () => {
    const { useCase, rows } = build({ ticketCounts: async () => ({ voided: 0, total: 0 }), humanDecisions: async () => ({ decided: 0, approved: 0 }) })
    await useCase.execute(caller(), WINDOW, 'real', 'manager:u1')
    for (const id of ['ticket.void_rate', 'ai.proposal_approval_rate']) {
      const row = Array.from(rows.values()).find((r) => r.metric_id === id)!
      expect(row).toMatchObject({ state: 'missing', value: null, numerator: null, denominator: null, data_status: 'insufficient_evidence' })
    }
  })

  it('does not store a failed reading, so that a later run can store it; the others are stored', async () => {
    let broken = true
    const { useCase, rows } = build({ leafBetween: async () => { if (broken) throw new Error('db down'); return { net_kg: '1.0', amount_vnd: big(10), tickets: 1 } } })
    const first = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(first!.not_stored.filter((n) => n.reason === 'error').map((n) => n.metric_id).sort()).toEqual(['leaf.amount_vnd', 'leaf.net_kg'])
    expect(Array.from(rows.values()).some((r) => r.metric_id.startsWith('leaf.'))).toBe(false)
    expect(rows.size).toBe(8)
    broken = false
    const second = await useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(second).toMatchObject({ inserted: 2, existing: 8 })
  })

  it('stores nothing for a settlement metric when no closed period ends in the window, and a draft period is not stored', async () => {
    const none = build({ periodsEnding: async () => [] })
    expect(await none.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')).toMatchObject({ inserted: 7, not_stored: [] })
    const draft = build({ periodsEnding: async () => [{ code: 'P2', date_to: '2026-11-15', status: 'DRAFT', closed_at: null }] })
    const result = await draft.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(Array.from(draft.rows.values()).some((r) => r.scope_key.startsWith('period:'))).toBe(false)
    // As of the end of the window (2026-11-15) the draft is not due yet (its deadline is 2026-11-18 17:00 UTC), so it is not late and the rate is missing, not 0.
    expect(result!.inserted).toBe(7)
    expect(Array.from(draft.rows.values()).find((r) => r.metric_id === 'period_closed_on_time_rate')).toMatchObject({ state: 'missing', value: null })
  })

  it('marks an instant figure read long after its day as approximate, and not one read the day after', async () => {
    const late = build()
    await late.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(Array.from(late.rows.values()).find((r) => r.metric_id === 'payable.open_total_vnd')!.quality).toMatchObject({ approximate: true })
    expect(Array.from(late.rows.values()).find((r) => r.metric_id === 'leaf.net_kg')!.quality).not.toHaveProperty('approximate')
    const fresh = build({}, new Date('2026-11-16T05:00:00Z'))
    await fresh.useCase.execute(caller(), WINDOW, 'synthetic', 'manager:u1')
    expect(Array.from(fresh.rows.values()).find((r) => r.metric_id === 'payable.open_total_vnd')!.quality).not.toHaveProperty('approximate')
  })

  it('refuses every role but the manager, an open or invalid window, and a missing provenance, before any read', async () => {
    const { useCase, src, rows } = build()
    for (const role of ['accountant', 'officer', 'admin', undefined, ''] as unknown as MetricRole[]) {
      await expect(useCase.execute({ htxProfileId: 'htx-1', role }, WINDOW, 'synthetic', 'manager:u1')).rejects.toBeInstanceOf(ForbiddenError)
    }
    await expect(useCase.execute(caller(), { from: '2026-11-01', to: '2026-11-29' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_WINDOW_NOT_CLOSED' })
    await expect(useCase.execute(caller(), { from: '2026-11-01', to: '2026-12-30' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_WINDOW_NOT_CLOSED' })
    await expect(useCase.execute(caller(), { from: '2026-11-20', to: '2026-11-10' }, 'synthetic', 'm')).rejects.toMatchObject({ code: 'METRIC_PERIOD_REQUIRED' })
    await expect(useCase.execute(caller(), { from: '2026-02-31', to: '2026-03-01' }, 'synthetic', 'm')).rejects.toBeInstanceOf(ValidationError)
    for (const provenance of [undefined, '', 'official'] as never[]) {
      await expect(useCase.execute(caller(), WINDOW, provenance, 'm')).rejects.toMatchObject({ code: 'METRIC_PROVENANCE_REQUIRED' })
    }
    expect(src.reads).toEqual([])
    expect(rows.size).toBe(0)
    // Yesterday is closed; today is not.
    await expect(useCase.execute(caller(), { from: '2026-11-28', to: '2026-11-28' }, 'synthetic', 'm')).resolves.not.toBeNull()
  })

  it('writes only for the cooperative of the caller', async () => {
    const { useCase, rows } = build()
    await useCase.execute(caller('manager', 'htx-9'), WINDOW, 'synthetic', 'manager:u1')
    expect(new Set(Array.from(rows.values()).map((r) => r.htx_profile_id))).toEqual(new Set(['htx-9']))
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError } from '@/domain/errors'
import { decimalDifference, reconcileRow } from '@/domain/metrics/reconcile'
import type { MetricRole } from '@/domain/metrics/catalog'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { DirectorBoard } from '@/domain/board/views'
import { MetricReader } from '@/application/metrics/MetricReader'
import { ReconcileMetricsUseCase, type PeriodScreens } from '@/application/metrics/ReconcileMetricsUseCase'
import type { StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

const B = BigInt
// 2026-11-28 10:00 in Vietnam.
const NOW = new Date('2026-11-28T03:00:00Z')

describe('decimalDifference', () => {
  it('subtracts exactly, whole and with decimals', () => {
    expect(decimalDifference('1845000', '1875000')).toBe('-30000')
    expect(decimalDifference('62.0', '62.0')).toBe('0.0')
    expect(decimalDifference('0.3', '0.1')).toBe('0.2')
    expect(decimalDifference('5', '62.5')).toBe('-57.5')
    expect(decimalDifference('-0.5', '0.25')).toBe('-0.75')
  })
})

describe('reconcileRow', () => {
  const reading = { state: 'ok' as const, value: '1000000', data_status: 'synthetic' as const, detail: { closed_unpaid: '400000' } }
  it('gives a difference only for an independent comparison, and keeps the parts', () => {
    expect(reconcileRow({ id: 'm', version: 1 }, 'independent', '970000', reading)).toMatchObject({ comparison: 'independent', difference: '-30000', detail: { closed_unpaid: '400000' } })
    expect(reconcileRow({ id: 'm', version: 1 }, 'same_source', '1000000', reading).difference).toBeNull()
    expect(reconcileRow({ id: 'm', version: 1 }, 'no_old_figure', null, reading)).toMatchObject({ old_value: null, difference: null })
  })

  it('has no difference when a side is missing, and carries the state and data status', () => {
    expect(reconcileRow({ id: 'm', version: 1 }, 'independent', null, { state: 'missing', value: null, data_status: 'insufficient_evidence', detail: null }))
      .toEqual({ metric_id: 'm', version: 1, comparison: 'independent', old_value: null, new_value: null, difference: null, detail: null, note: null, state: 'missing', data_status: 'insufficient_evidence' })
  })
})

describe('ReconcileMetricsUseCase', () => {
  const source: MetricSource = {
    leafBetween: async () => ({ net_kg: '62.0', amount_vnd: B(620000), tickets: 4 }),
    ticketCounts: async () => ({ voided: 0, total: 0 }),
    closedUnpaidVnd: async () => B(400000),
    openPayableInputs: async () => ({ closedUnpaidVnd: B(400000), households: [{ leafVnd: B(670000), advancesVnd: B(100000), outstandingVnd: B(30000) }] }),
    periodFacts: async () => null,
    periodsEnding: async () => [],
    periodsClosedSince: async () => [],
    agentEnabled: async () => true,
    humanDecisions: async () => ({ decided: 0, approved: 0 }),
    // The dual run never reads the agent figures: a call would be a product change, so the fakes throw.
    agentDecisions: async () => { throw new Error('agentDecisions must not be read by the dual run') },
    agentExecutions: async () => { throw new Error('agentExecutions must not be read by the dual run') },
    agentCostAndOutcomes: async () => { throw new Error('agentCostAndOutcomes must not be read by the dual run') },
    periodLines: jest.fn(async (_h: string, code: string) => (code === 'P1' ? { period_id: 'p-1', status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-10', total_vnd: B(700000), paid_vnd: B(300000) } : null)),
  }
  const dashboard = {
    leaf: { net_kg: 62, amount_vnd: '620000', tickets: 4, yesterday_net_kg: 5 },
    payable: { unpaid_lines_vnd: '400000', unsettled_leaf_vnd: '670000', unsettled_advances_vnd: '100000', total_vnd: '970000' },
  } as unknown as DirectorBoard
  const boardRead = jest.fn(async () => dashboard)
  const build = () => new ReconcileMetricsUseCase(new MetricReader(source), source, { read: boardRead }, () => NOW)
  const caller = { htxProfileId: 'htx-1', role: 'accountant' as const }
  const before = process.env.DXOS_METRIC_SHADOW
  afterEach(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before; boardRead.mockClear(); (source.periodLines as jest.Mock).mockClear() })

  it('does nothing while the shadow flag is off: no report, no board read', async () => {
    delete process.env.DXOS_METRIC_SHADOW
    expect(await build().execute(caller, 'P1', 'synthetic')).toBeNull()
    expect(boardRead).not.toHaveBeenCalled()
  })

  it('marks what each line proves: only the payable total is an independent comparison, with its parts', async () => {
    process.env.DXOS_METRIC_SHADOW = '1'
    const report = await build().execute(caller, 'P1', 'real')
    expect(report).toMatchObject({ period_code: 'P1', period: { from: '2026-11-01', to: '2026-11-10' } })
    const by = Object.fromEntries(report!.rows.map((r) => [r.metric_id, r]))
    expect(by['payable.open_total_vnd']).toMatchObject({ comparison: 'independent', old_value: '970000', new_value: '1000000', difference: '-30000', state: 'ok', data_status: 'real' })
    expect(by['payable.open_total_vnd'].note).toMatch(/không cùng một ảnh chụp/)
    expect(by['leaf.net_kg'].note).toBeNull()
    expect(by['payable.open_total_vnd'].detail).toEqual({ closed_unpaid: '400000', open_leaf: '670000', open_advances: '-100000', carried_balance: '30000', floor_adjustment: '0' })
    for (const id of ['leaf.net_kg', 'leaf.amount_vnd', 'payable.closed_unpaid_vnd']) {
      expect(by[id].comparison).toBe('same_source')
      expect(by[id].difference).toBeNull() // agreement of a source with itself is not shown as a difference of 0
    }
    expect(by['leaf.net_kg']).toMatchObject({ old_value: '62.0', new_value: '62.0' })
    expect(by['settlement.period_total_vnd']).toMatchObject({ comparison: 'no_old_figure', old_value: null, new_value: '700000', difference: null })
  })

  describe('the stored observations of the period against the screens', () => {
    const stored = (metric_id: string, value: string | null, extra: Partial<StoredMetricObservation> = {}): StoredMetricObservation =>
      ({ id: `row-${metric_id}`, metric_id, version: 1, scope_key: 'htx', as_of: NOW, state: value === null ? 'missing' : 'ok', value, data_status: value === null ? 'insufficient_evidence' : 'synthetic', detail: null, quality: null, read_at: null, ...extra })
    const observations = [
      stored('leaf.net_kg', '62.0'), // the writer casts the text, so the stored scale is kept: "62.0" is read back as "62.0"
      stored('leaf.amount_vnd', '620000'),
      stored('ticket.void_rate', '0.1429'),
      stored('settlement.period_total_vnd', '700000', { scope_key: 'period:P1' }),
      stored('settlement.close_to_paid_hours', '15.0', { scope_key: 'period:P1', detail: { p90: '22.2' }, as_of: new Date('2026-11-16T03:00:00Z'), read_at: '2026-11-17T01:00:00.000Z', quality: { provisional: true, censored: 1 } }),
      stored('ai.proposal_approval_rate', '0.6667'), // v1: 4 of 6 decisions of a person in the 28 days
    ]
    const forPeriod = jest.fn(async (..._args: unknown[]) => observations)
    const screens: PeriodScreens = {
      settlementTotalVnd: jest.fn(async () => '700000'),
      purchasesTotal: jest.fn(async () => ({ net_kg: '62.0', amount_vnd: '630000' })),
      hpdiApproval: jest.fn(async () => ({ approved: 4, decided: 7 })), // legacy HPDI: 4 of 7 in 30 days
    }
    const withStored = (over: Partial<PeriodScreens> = {}) => new ReconcileMetricsUseCase(new MetricReader(source), source, { read: boardRead }, () => NOW, { repository: { append: async () => ({ added: false as const, stored_hash: '' }), appendSuperseding: async () => ({ kind: 'existing' as const }), forPeriod }, screens: { ...screens, ...over } })

    it('lists the eight stored figures with the screen figure where one exists, and the difference of the independent ones', async () => {
      process.env.DXOS_METRIC_SHADOW = '1'
      const report = await withStored().execute(caller, 'P1', 'synthetic')
      const by = Object.fromEntries(report!.stored.map((r) => [r.metric_id, r]))
      expect(Object.keys(by)).toEqual(['leaf.net_kg', 'leaf.amount_vnd', 'ticket.void_rate', 'period_closed_on_time_rate', 'settlement.period_total_vnd', 'settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'ai.proposal_approval_rate'])
      // The same kg is a difference of zero; the money differs by 10.000 (old 630.000, stored 620.000).
      expect(by['leaf.net_kg']).toMatchObject({ comparison: 'independent', old_value: '62.0', new_value: '62.0', difference: '0.0', data_status: 'synthetic' })
      expect(by['leaf.amount_vnd']).toMatchObject({ comparison: 'independent', old_value: '630000', new_value: '620000', difference: '10000' })
      expect(by['settlement.period_total_vnd']).toMatchObject({ comparison: 'independent', old_value: '700000', new_value: '700000', difference: '0' })
      for (const id of ['ticket.void_rate', 'settlement.close_to_paid_hours']) expect(by[id]).toMatchObject({ comparison: 'no_old_figure', old_value: null, difference: null })
      expect(by['settlement.close_to_paid_hours']).toMatchObject({ new_value: '15.0', detail: { p90: '22.2' } })
      // Each stored line says as of when it is, when it was read, and how good it is.
      expect(by['settlement.close_to_paid_hours']).toMatchObject({ as_of: '2026-11-16T03:00:00.000Z', read_at: '2026-11-17T01:00:00.000Z', quality: { provisional: true, censored: 1 } })
      // Two aggregations of the same stored rows: said so, so that a difference of 0 is not read as an independent check.
      expect(by['settlement.period_total_vnd'].note).toMatch(/cùng các dòng đã lưu/)
      // The approval rate: v1 (4 of 6) against the HPDI figure (4 of 7) is a difference, and the note names the two definitions.
      expect(by['ai.proposal_approval_rate']).toMatchObject({ comparison: 'different_window', old_value: '0.5714', new_value: '0.6667', difference: '-0.0953' })
      expect(by['ai.proposal_approval_rate'].note).toMatch(/30 ngày.*28 ngày/)
      expect(by['ai.proposal_approval_rate'].note).toMatch(/lúc đọc báo cáo/) // the HPDI side is read at report time, not as of the period end
      // The first call asks for the period of this cooperative, by its code and exactly its days: 2026-11-01 00:00 VN to 2026-11-11 00:00 VN.
      expect(forPeriod).toHaveBeenCalledWith('htx-1', 'P1', new Date('2026-10-31T17:00:00Z'), new Date('2026-11-10T17:00:00Z'))
      expect(screens.settlementTotalVnd).toHaveBeenCalledWith('p-1')
      expect(screens.purchasesTotal).toHaveBeenCalledWith('2026-11-01', '2026-11-10')
    })

    it('says a figure was not stored yet, with the old figure beside it and no difference, never a 0', async () => {
      process.env.DXOS_METRIC_SHADOW = '1'
      const report = await withStored().execute(caller, 'P1', 'synthetic')
      const missing = report!.stored.filter((r) => r.state === 'missing')
      expect(missing.map((r) => r.metric_id).sort()).toEqual(['period_closed_on_time_rate', 'settlement.line_first_pass_rate'])
      for (const row of missing) expect(row).toMatchObject({ new_value: null, difference: null, data_status: 'insufficient_evidence', note: expect.stringMatching(/Chưa có quan sát đã ghi/) })
    })

    it('has no old figure when a screen fails, and does not fail the report', async () => {
      process.env.DXOS_METRIC_SHADOW = '1'
      const report = await withStored({ settlementTotalVnd: async () => { throw new Error('boom') }, purchasesTotal: async () => null }).execute(caller, 'P1', 'synthetic')
      const by = Object.fromEntries(report!.stored.map((r) => [r.metric_id, r]))
      for (const id of ['leaf.net_kg', 'leaf.amount_vnd', 'settlement.period_total_vnd']) expect(by[id]).toMatchObject({ old_value: null, difference: null })
      expect(by['settlement.period_total_vnd'].new_value).toBe('700000')
    })

    it('leaves the live rows and the stored rows of a report without a store exactly as before', async () => {
      process.env.DXOS_METRIC_SHADOW = '1'
      const plain = await build().execute(caller, 'P1', 'synthetic')
      expect(plain!.stored).toEqual([])
      const both = await withStored().execute(caller, 'P1', 'synthetic')
      expect(both!.rows).toEqual(plain!.rows)
    })

    it('does nothing while the flag is off, and never reads the store for a refused role', async () => {
      delete process.env.DXOS_METRIC_SHADOW
      expect(await withStored().execute(caller, 'P1', 'synthetic')).toBeNull()
      process.env.DXOS_METRIC_SHADOW = '1'
      await expect(withStored().execute({ ...caller, role: 'officer' }, 'P1', 'synthetic')).rejects.toBeInstanceOf(ForbiddenError)
      expect(forPeriod).not.toHaveBeenCalled()
    })
    afterEach(() => { forPeriod.mockClear() })
  })

  it('refuses every asOf but now, before any read', async () => {
    process.env.DXOS_METRIC_SHADOW = '1'
    await expect(build().execute(caller, 'P1', 'real', new Date('2026-10-01T00:00:00Z'))).rejects.toMatchObject({ code: 'METRIC_AS_OF_NOT_NOW' })
    await expect(build().execute(caller, 'P1', 'real', new Date(NOW.getTime() + 60 * 60 * 1000))).rejects.toMatchObject({ code: 'METRIC_AS_OF_NOT_NOW' })
    expect(boardRead).not.toHaveBeenCalled()
    await expect(build().execute(caller, 'P1', 'real', new Date(NOW.getTime() + 1000))).resolves.not.toBeNull()
  })

  it('allows by list before any query: manager and accountant only, an unknown or missing role is refused', async () => {
    process.env.DXOS_METRIC_SHADOW = '1'
    for (const role of ['officer', 'admin', undefined, ''] as unknown as MetricRole[]) {
      await expect(build().execute({ ...caller, role }, 'P1', 'real')).rejects.toBeInstanceOf(ForbiddenError)
    }
    expect(boardRead).not.toHaveBeenCalled()
    await expect(build().execute({ ...caller, role: 'manager' }, 'P1', 'real')).resolves.not.toBeNull()
  })

  it('refuses a missing or invalid provenance before it reads the period or the Dashboard', async () => {
    process.env.DXOS_METRIC_SHADOW = '1'
    for (const provenance of [undefined, '', 'official'] as never[]) {
      await expect(build().execute(caller, 'P1', provenance)).rejects.toMatchObject({ code: 'METRIC_PROVENANCE_REQUIRED' })
    }
    expect(source.periodLines).not.toHaveBeenCalled()
    expect(boardRead).not.toHaveBeenCalled()
  })

  it('finds a period of another cooperative as not found', async () => {
    process.env.DXOS_METRIC_SHADOW = 'true'
    await expect(build().execute(caller, 'OTHER', 'real')).rejects.toBeInstanceOf(NotFoundError)
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError } from '@/domain/errors'
import { decimalDifference, reconcileRow } from '@/domain/metrics/reconcile'
import type { MetricRole } from '@/domain/metrics/catalog'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { DirectorBoard } from '@/domain/board/views'
import { MetricReader } from '@/application/metrics/MetricReader'
import { ReconcileMetricsUseCase } from '@/application/metrics/ReconcileMetricsUseCase'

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
    humanDecisions: async () => ({ decided: 0, approved: 0 }),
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

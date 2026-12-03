// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError } from '@/domain/errors'
import { decimalDifference, reconcileRow } from '@/domain/metrics/reconcile'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { DirectorBoard } from '@/domain/board/views'
import { MetricReader } from '@/application/metrics/MetricReader'
import { ReconcileMetricsUseCase } from '@/application/metrics/ReconcileMetricsUseCase'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

const B = BigInt
const AS_OF = new Date('2026-11-28T03:00:00Z')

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
  it('has no difference when either side is missing, and carries the state and data status', () => {
    expect(reconcileRow({ id: 'm', version: 1 }, null, { state: 'missing', value: null, data_status: 'insufficient_evidence' }))
      .toEqual({ metric_id: 'm', version: 1, old_value: null, new_value: null, difference: null, state: 'missing', data_status: 'insufficient_evidence' })
    expect(reconcileRow({ id: 'm', version: 1 }, '970000', { state: 'ok', value: '1000000', data_status: 'synthetic' }).difference).toBe('-30000')
  })
})

describe('ReconcileMetricsUseCase', () => {
  const source: MetricSource = {
    leafBetween: async () => ({ net_kg: '0.0', amount_vnd: B(0), tickets: 0 }),
    ticketCounts: async () => ({ voided: 0, total: 0 }),
    closedUnpaidVnd: async () => B(400000),
    openHouseholds: async () => [{ leafVnd: B(670000), advancesVnd: B(100000), outstandingVnd: B(30000) }],
    periodLines: async (_h, code) => (code === 'P1' ? { status: 'CLOSED', date_from: '2026-11-01', date_to: '2026-11-10', total_vnd: B(700000), paid_vnd: B(300000) } : null),
  }
  const dashboard = { payable: { unpaid_lines_vnd: '400000', unsettled_leaf_vnd: '670000', unsettled_advances_vnd: '100000', total_vnd: '970000' } } as unknown as DirectorBoard
  const boardRead = jest.fn(async () => dashboard)
  const build = () => new ReconcileMetricsUseCase(new MetricReader(source), source, { read: boardRead }, { leafBetween: async () => ({ net_kg: 0, amount_vnd: B(0), tickets: 0 }) })
  const caller = { htxProfileId: 'htx-1', role: 'accountant' as const }
  const before = process.env.DXOS_METRIC_SHADOW
  afterEach(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before; boardRead.mockClear() })

  it('does nothing while the shadow flag is off: no report, no board read', async () => {
    delete process.env.DXOS_METRIC_SHADOW
    expect(await build().execute(caller, 'P1', AS_OF)).toBeNull()
    expect(boardRead).not.toHaveBeenCalled()
  })

  it('lists old, new and the difference per metric, and the -30.000 of the payable total', async () => {
    process.env.DXOS_METRIC_SHADOW = '1'
    const report = await build().execute(caller, 'P1', AS_OF)
    expect(report).toMatchObject({ period_code: 'P1', period: { from: '2026-11-01', to: '2026-11-10' } })
    const by = Object.fromEntries(report!.rows.map((r) => [r.metric_id, r]))
    expect(by['payable.open_total_vnd']).toMatchObject({ old_value: '970000', new_value: '1000000', difference: '-30000', state: 'ok', data_status: 'synthetic' })
    expect(by['payable.closed_unpaid_vnd']).toMatchObject({ old_value: '400000', new_value: '400000', difference: '0' })
    expect(by['leaf.net_kg']).toMatchObject({ old_value: '0.0', new_value: '0.0', difference: '0.0' })
    expect(by['settlement.period_total_vnd']).toMatchObject({ old_value: '700000', new_value: '700000', difference: '0' })
  })

  it('refuses the officer, and a period of another cooperative is not found', async () => {
    process.env.DXOS_METRIC_SHADOW = 'true'
    await expect(build().execute({ ...caller, role: 'officer' }, 'P1', AS_OF)).rejects.toBeInstanceOf(ForbiddenError)
    await expect(build().execute(caller, 'OTHER', AS_OF)).rejects.toBeInstanceOf(NotFoundError)
  })
})

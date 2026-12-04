/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import * as snapshots from '@/app/api/metrics/snapshots/route'
import * as reconciliation from '@/app/api/metrics/reconciliation/route'

const record = jest.fn()
const reconcile = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricSource', () => ({ PrismaMetricSource: jest.fn() }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricObservationRepository', () => ({ PrismaMetricObservationRepository: jest.fn() }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({ PrismaDataQualityIssueRepository: jest.fn() }))
jest.mock('@/infrastructure/db/board/PrismaBoardSource', () => ({ PrismaBoardSource: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))
jest.mock('@/infrastructure/db/report/PrismaReportSource', () => ({ PrismaReportSource: jest.fn() }))
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiSource', () => ({ PrismaHpdiSource: jest.fn() }))
jest.mock('@/application/board/DirectorBoardUseCase', () => ({ DirectorBoardUseCase: jest.fn() }))
jest.mock('@/application/ledger/SettlementUseCases', () => ({ GetSettlementUseCase: jest.fn() }))
jest.mock('@/application/report/SeasonReportUseCase', () => ({ SeasonReportUseCase: jest.fn() }))
jest.mock('@/application/metrics/RecordMetricObservationsUseCase', () => ({ RecordMetricObservationsUseCase: jest.fn(() => ({ execute: record })) }))
jest.mock('@/application/metrics/ReconcileMetricsUseCase', () => ({ ReconcileMetricsUseCase: jest.fn(() => ({ execute: reconcile })) }))

const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc' })
const post = (body: unknown) => snapshots.POST(new Request('http://x/api/metrics/snapshots', { method: 'POST', body: JSON.stringify(body) }), {})
const get = (query: string) => reconciliation.GET(new Request(`http://x/api/metrics/reconciliation${query}`), {})
const VALID = { from: '2026-11-01', to: '2026-11-15', data_status: 'synthetic' }
const before = process.env.DXOS_METRIC_SHADOW

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_METRIC_SHADOW = '1'
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

describe('with the shadow flag off, both routes answer 404 to everyone, before the session and before any read', () => {
  it.each(['unset', '0', 'false', ''])('flag %p', async (value) => {
    if (value === 'unset') delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    signIn('manager')
    expect((await post(VALID)).status).toBe(404)
    expect((await get('?period=P1&data_status=synthetic')).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(reconcile).not.toHaveBeenCalled()
  })
})

describe('POST /api/metrics/snapshots', () => {
  it('hands the packs of the session to the writer, so a cooperative without tea-core gets no tea figure', async () => {
    ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'manager-1', role: 'manager', htxCode: 'TC', htxProfileId: 'htx-tc', enabledPacks: [] })
    record.mockResolvedValue({ inserted: 0 })
    await post(VALID)
    expect(record).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', role: 'manager', packs: [] }, expect.anything(), 'synthetic', 'manager:manager-1')
    // The writer gets the issue repository as its 5th argument: dropping it would silently stop the filing.
    expect((RecordMetricObservationsUseCase as unknown as jest.Mock).mock.calls[0][4]).toBeInstanceOf(PrismaDataQualityIssueRepository)
  })

  it('lets the manager record a window, for the cooperative of the session and as that manager', async () => {
    signIn('manager')
    record.mockResolvedValue({ window: { from: '2026-11-01', to: '2026-11-15' }, inserted: 10, existing: 0, not_stored: [] })
    const res = await post(VALID)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { window: { from: '2026-11-01', to: '2026-11-15' }, inserted: 10, existing: 0, not_stored: [] } })
    expect(record).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', role: 'manager' }, { from: '2026-11-01', to: '2026-11-15' }, 'synthetic', 'manager:manager-1')
  })

  it.each(['accountant', 'officer', 'farmer'])('refuses the %s', async (role) => {
    signIn(role)
    expect((await post(VALID)).status).toBe(403)
    expect(record).not.toHaveBeenCalled()
  })

  it('needs the data status stated, real days, and takes no cooperative from the caller', async () => {
    signIn('manager')
    expect((await post({ from: '2026-11-01', to: '2026-11-15' })).status).toBe(400)
    expect((await post({ ...VALID, data_status: 'official' })).status).toBe(400)
    expect((await post({ ...VALID, from: 'yesterday' })).status).toBe(400)
    expect((await post({ ...VALID, htx_profile_id: 'htx-other' })).status).toBe(400)
    expect(record).not.toHaveBeenCalled()
  })
})

describe('POST /api/metrics/snapshots, the window', () => {
  it('answers 400 for a window longer than 400 days: the use case says so with its own code', async () => {
    signIn('manager')
    const { ValidationError } = jest.requireActual('@/domain/errors')
    record.mockRejectedValue(new ValidationError('Khoảng ngày tối đa là 400 ngày.', 'METRIC_WINDOW_TOO_LONG'))
    const res = await post({ ...VALID, from: '2025-01-01' })
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('METRIC_WINDOW_TOO_LONG')
  })
})

describe('GET /api/metrics/reconciliation', () => {
  it('lets the manager read the report of a period of the session cooperative', async () => {
    signIn('manager')
    reconcile.mockResolvedValue({ period_code: 'P1', rows: [], stored: [] })
    const res = await get('?period=P1&data_status=real')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { period_code: 'P1', rows: [], stored: [] } })
    expect(reconcile).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', role: 'manager' }, 'P1', 'real')
  })

  it.each(['accountant', 'officer', 'farmer'])('refuses the %s', async (role) => {
    signIn(role)
    expect((await get('?period=P1&data_status=real')).status).toBe(403)
    expect(reconcile).not.toHaveBeenCalled()
  })

  it('needs a period and a stated data status', async () => {
    signIn('manager')
    expect((await get('?data_status=real')).status).toBe(400)
    expect((await get('?period=P1')).status).toBe(400)
    expect((await get('?period=P1&data_status=official')).status).toBe(400)
    expect(reconcile).not.toHaveBeenCalled()
  })

  it('refuses a period code longer than 64 characters with 400 VALIDATION_ERROR, before any read', async () => {
    signIn('manager')
    const res = await get(`?period=${'P'.repeat(65)}&data_status=real`)
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
    expect(reconcile).not.toHaveBeenCalled()
    expect((await get(`?period=${'P'.repeat(64)}&data_status=real`)).status).not.toBe(400)
  })
})

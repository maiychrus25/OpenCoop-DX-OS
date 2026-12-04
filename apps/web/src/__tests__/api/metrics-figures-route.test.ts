/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { NotFoundError } from '@/domain/errors'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import { GET } from '@/app/api/metrics/figures/route'

const list = jest.fn()
const one = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricObservationRepository', () => ({ PrismaMetricObservationRepository: jest.fn() }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({ PrismaDataQualityIssueRepository: jest.fn() }))
jest.mock('@/application/metrics/ReadMetricFigureUseCase', () => ({ ReadMetricFigureUseCase: jest.fn(() => ({ list, one })) }))

const signIn = (role: string, extra: object = {}) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', ...extra })
const get = (query = '') => GET(new Request(`http://x/api/metrics/figures${query}`), {})
const before = process.env.DXOS_METRIC_SHADOW

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_METRIC_SHADOW = '1'
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

describe('GET /api/metrics/figures', () => {
  it.each(['unset', '0', 'false', ''])('answers 404 with the flag %p, to everyone, before the session and before any read', async (value) => {
    if (value === 'unset') delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    signIn('manager')
    expect((await get()).status).toBe(404)
    expect((await get('?metric=leaf.net_kg&version=1')).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(ReadMetricFigureUseCase).not.toHaveBeenCalled()
  })

  it('lists the figures for the cooperative and the role of the session, with the packs of its row and the issue repository', async () => {
    signIn('accountant', { enabledPacks: ['tea-core'] })
    list.mockResolvedValue([{ metric_id: 'leaf.net_kg' }])
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { figures: [{ metric_id: 'leaf.net_kg' }] } })
    expect(list).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', role: 'accountant', packs: ['tea-core'] })
    expect((ReadMetricFigureUseCase as unknown as jest.Mock).mock.calls[0][1]).toBeInstanceOf(PrismaDataQualityIssueRepository)
  })

  it('returns one figure, the scope defaulting to htx, as the role of the session', async () => {
    signIn('officer')
    one.mockResolvedValue({ metric_id: 'leaf.net_kg', lineage: {} })
    const res = await get('?metric=leaf.net_kg&version=1')
    expect(await res.json()).toEqual({ data: { metric_id: 'leaf.net_kg', lineage: {} } })
    expect(one).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', role: 'officer', packs: undefined }, { metric_id: 'leaf.net_kg', version: 1, scope: 'htx' }, 'officer')
    await get('?metric=settlement.period_total_vnd&version=1&scope=period:P1')
    expect(one).toHaveBeenLastCalledWith(expect.anything(), { metric_id: 'settlement.period_total_vnd', version: 1, scope: 'period:P1' }, 'officer')
  })

  it('takes the cooperative from the session, never from the query: another key is a 400', async () => {
    signIn('manager')
    for (const q of ['?htx_profile_id=htx-other', '?metric=leaf.net_kg&version=1&htx=other', '?htx_code=ST']) expect((await get(q)).status).toBe(400)
    expect(one).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
  })

  it('answers 400 for a version or scope without a metric, and for a version that is not a positive integer', async () => {
    signIn('manager')
    for (const q of ['?version=1', '?scope=htx', '?metric=leaf.net_kg', '?metric=leaf.net_kg&version=0', '?metric=leaf.net_kg&version=1.5', '?metric=leaf.net_kg&version=x']) expect((await get(q)).status).toBe(400)
  })

  it.each(['farmer', 'agent'])('refuses the %s with 403', async (role) => {
    signIn(role)
    expect((await get()).status).toBe(403)
    expect(list).not.toHaveBeenCalled()
  })

  it('passes the answer of the use case through: a refused role is 403, an unknown figure 404', async () => {
    signIn('officer')
    one.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ForbiddenError' }))
    one.mockRejectedValueOnce(new NotFoundError())
    expect((await get('?metric=leaf.amount_vnd&version=1')).status).toBeGreaterThanOrEqual(400)
    expect((await get('?metric=nope&version=1')).status).toBe(404)
  })
})

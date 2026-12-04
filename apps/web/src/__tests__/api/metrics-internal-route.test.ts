/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError } from '@/domain/errors'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import { POST } from '@/app/api/internal/agent/metrics/snapshots/route'

const executeDaily = jest.fn()
const findByCode = jest.fn()
jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricSource', () => ({ PrismaMetricSource: jest.fn() }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricObservationRepository', () => ({ PrismaMetricObservationRepository: jest.fn() }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({ PrismaDataQualityIssueRepository: jest.fn() }))
jest.mock('@/infrastructure/db/farm/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn(() => ({ findByCode })) }))
jest.mock('@/application/metrics/RecordMetricObservationsUseCase', () => ({ RecordMetricObservationsUseCase: jest.fn(() => ({ executeDaily })) }))

const post = (body: unknown = { data_status: 'synthetic' }) =>
  POST(new Request('http://web/api/internal/agent/metrics/snapshots', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), undefined)
const before = process.env.DXOS_METRIC_SHADOW
const RESULT = { window: { from: '2026-11-30', to: '2026-11-30' }, as_of: '2026-11-30T17:00:00.000Z', inserted: 9, existing: 0, superseded: [], changed: [], not_stored: [] }

describe('POST /api/internal/agent/metrics/snapshots', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DXOS_METRIC_SHADOW = '1'
    ;(requireAgentCaller as jest.Mock).mockResolvedValue({ sub: 'sa-st', azp: 'dxos-agent-st', htxCode: 'ST', roles: ['agent'] })
    findByCode.mockResolvedValue({ id: 'htx-st' })
    executeDaily.mockResolvedValue(RESULT)
  })
  afterAll(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

  it.each(['unset', '0', 'false', ''])('answers 404 with the switch %p, before the gateway check and before anything is read', async (value) => {
    if (value === 'unset') delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    expect((await post()).status).toBe(404)
    expect(requireAgentCaller).not.toHaveBeenCalled()
    expect(findByCode).not.toHaveBeenCalled()
    expect(executeDaily).not.toHaveBeenCalled()
  })

  it('refuses a caller that fails the gateway or token check, before it reads anything', async () => {
    ;(requireAgentCaller as jest.Mock).mockRejectedValue(new ForbiddenError('INTERNAL_GATEWAY_REQUIRED'))
    expect((await post()).status).toBe(403)
    expect(findByCode).not.toHaveBeenCalled()
    expect(executeDaily).not.toHaveBeenCalled()
  })

  it('records for the cooperative of the token as the scheduler, never one named in the body', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: RESULT })
    expect(findByCode).toHaveBeenCalledWith('ST')
    expect(executeDaily).toHaveBeenCalledWith({ htxProfileId: 'htx-st', role: 'manager' }, 'synthetic', 'scheduler')
    expect((await post({ data_status: 'synthetic', htx_code: 'OTHER' })).status).toBe(400)
    expect((await post({ data_status: 'synthetic', htx_profile_id: 'htx-other' })).status).toBe(400)
    expect(findByCode).toHaveBeenCalledTimes(1)
  })

  it('hands the packs of the cooperative to the writer', async () => {
    findByCode.mockResolvedValue({ id: 'htx-st', enabledPacks: [] })
    await post()
    expect(executeDaily).toHaveBeenCalledWith({ htxProfileId: 'htx-st', role: 'manager', packs: [] }, 'synthetic', 'scheduler')
    // The writer gets the issue repository as its 5th argument: dropping it would silently stop the filing.
    expect((RecordMetricObservationsUseCase as unknown as jest.Mock).mock.calls[0][4]).toBeInstanceOf(PrismaDataQualityIssueRepository)
  })

  it('needs the data status stated, and a body that is JSON', async () => {
    expect((await post({})).status).toBe(400)
    expect((await post({ data_status: 'official' })).status).toBe(400)
    expect((await post('not json')).status).toBe(400)
    expect(executeDaily).not.toHaveBeenCalled()
  })

  it('answers 404 for a token whose cooperative is gone, and a second call answers with what the writer says: nothing added', async () => {
    findByCode.mockResolvedValueOnce(null)
    expect((await post()).status).toBe(404)
    expect(executeDaily).not.toHaveBeenCalled()
    executeDaily.mockResolvedValueOnce({ ...RESULT, inserted: 0, existing: 9 })
    expect(await (await post()).json()).toEqual({ data: { ...RESULT, inserted: 0, existing: 9 } })
  })
})

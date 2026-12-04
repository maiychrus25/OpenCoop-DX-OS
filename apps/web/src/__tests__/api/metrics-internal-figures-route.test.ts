/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError } from '@/domain/errors'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import { GET } from '@/app/api/internal/agent/metrics/figures/route'

const one = jest.fn()
const findByCode = jest.fn()
jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/metrics/PrismaMetricObservationRepository', () => ({ PrismaMetricObservationRepository: jest.fn() }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({ PrismaDataQualityIssueRepository: jest.fn() }))
jest.mock('@/infrastructure/db/farm/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn(() => ({ findByCode })) }))
jest.mock('@/application/metrics/ReadMetricFigureUseCase', () => ({ ReadMetricFigureUseCase: jest.fn(() => ({ one })) }))

const get = (query = '?metric=ai.proposal_approval_rate&version=1') => GET(new Request(`http://web/api/internal/agent/metrics/figures${query}`), undefined)
const before = process.env.DXOS_METRIC_SHADOW

describe('GET /api/internal/agent/metrics/figures', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DXOS_METRIC_SHADOW = '1'
    ;(requireAgentCaller as jest.Mock).mockResolvedValue({ sub: 'sa-st', azp: 'dxos-agent-st', htxCode: 'ST', roles: ['agent'] })
    findByCode.mockResolvedValue({ id: 'htx-st', enabledPacks: ['tea-core'] })
    one.mockResolvedValue({ metric_id: 'ai.proposal_approval_rate' })
  })
  afterAll(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

  it.each(['unset', '0', 'false', ''])('404 with the flag off for everyone, before the gateway check and before anything is read (switch %p)', async (value) => {
    if (value === 'unset') delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    expect((await get()).status).toBe(404)
    expect(requireAgentCaller).not.toHaveBeenCalled()
    expect(findByCode).not.toHaveBeenCalled()
    expect(ReadMetricFigureUseCase).not.toHaveBeenCalled()
  })

  it('refuses a caller that fails the gateway or token check, before it reads anything', async () => {
    ;(requireAgentCaller as jest.Mock).mockRejectedValue(new ForbiddenError('INTERNAL_GATEWAY_REQUIRED'))
    expect((await get()).status).toBe(403)
    expect(findByCode).not.toHaveBeenCalled()
    expect(one).not.toHaveBeenCalled()
  })

  it('reads for the cooperative of the token as the agent viewer, with the issue repository', async () => {
    const res = await get('?metric=ai.proposal_approval_rate&version=1&scope=htx')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { metric_id: 'ai.proposal_approval_rate' } })
    expect(findByCode).toHaveBeenCalledWith('ST')
    expect(one).toHaveBeenCalledWith({ htxProfileId: 'htx-st', role: 'manager', packs: ['tea-core'] }, { metric_id: 'ai.proposal_approval_rate', version: 1, scope: 'htx' }, 'agent')
    expect((ReadMetricFigureUseCase as unknown as jest.Mock).mock.calls[0][1]).toBeInstanceOf(PrismaDataQualityIssueRepository)
  })

  it('the cooperative comes from the session/token, never from the query', async () => {
    for (const q of ['?metric=ai.proposal_approval_rate&version=1&htx_code=OTHER', '?metric=ai.proposal_approval_rate&version=1&htx_profile_id=htx-x']) expect((await get(q)).status).toBe(400)
    expect(findByCode).not.toHaveBeenCalled()
    expect(one).not.toHaveBeenCalled()
    await get()
    expect(findByCode).toHaveBeenCalledWith('ST')
  })

  it('400 on an unknown query key', async () => {
    expect((await get('?metric=ai.proposal_approval_rate&version=1&unknown=1')).status).toBe(400)
    expect(one).not.toHaveBeenCalled()
  })

  it('both doors call ReadMetricFigureUseCase', async () => {
    await get()
    expect(ReadMetricFigureUseCase).toHaveBeenCalledTimes(1)
    expect(one).toHaveBeenCalledTimes(1)
  })

  it('needs a metric and an integer version', async () => {
    for (const q of ['', '?metric=ai.proposal_approval_rate', '?version=1', '?metric=ai.proposal_approval_rate&version=0', '?metric=ai.proposal_approval_rate&version=x']) expect((await get(q)).status).toBe(400)
    expect(one).not.toHaveBeenCalled()
  })

  it('is 404 for a cooperative the token names that does not exist', async () => {
    findByCode.mockResolvedValue(null)
    expect((await get()).status).toBe(404)
    expect(one).not.toHaveBeenCalled()
  })

  it('answers 403 METRIC_FORBIDDEN when the use case refuses a non-ai metric', async () => {
    one.mockRejectedValue(new ForbiddenError('Agent chỉ được xem chỉ số ai.*.', 'METRIC_FORBIDDEN'))
    const res = await get('?metric=leaf.net_kg&version=1')
    expect(res.status).toBe(403)
    expect(JSON.stringify(await res.json())).toContain('METRIC_FORBIDDEN')
  })
})

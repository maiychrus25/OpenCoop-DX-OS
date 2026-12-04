/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP19-03 N11: the four paths that write `origin: 'agent'` answer a caller without an agent token with 401 (403 without the gateway
// header) and reach no use case. The real `requireAgentCaller` runs; only the token verifier and what sits behind the routes are replaced.

const created = jest.fn(async () => ({ id: 'prop-1' }))
const improvement = jest.fn()
const strategy = jest.fn()
const proposeSpec = jest.fn()

jest.mock('@/infrastructure/auth/agent-token-verifier', () => {
  const { UnauthorizedError } = jest.requireActual('@/domain/errors')
  return {
    KeycloakAgentTokenVerifier: jest.fn().mockImplementation(() => ({
      verify: async (token: string) => {
        if (token !== 'good-tok') throw new UnauthorizedError('Invalid token')
        return { sub: 'sa', azp: 'dxos-agent-tc', htxCode: 'TC', roles: ['agent'] }
      },
    })),
  }
})
jest.mock('@/application/agent/CreateProposalUseCase', () => ({ CreateProposalUseCase: jest.fn().mockImplementation(() => ({ execute: created })) }))
jest.mock('@/application/agent/improvement/CreateImprovementUseCase', () => ({
  ...jest.requireActual('@/application/agent/improvement/CreateImprovementUseCase'),
  CreateImprovementUseCase: jest.fn().mockImplementation(() => ({ execute: improvement })),
}))
jest.mock('@/application/agent/strategy/CreateStrategyPlanUseCase', () => ({
  ...jest.requireActual('@/application/agent/strategy/CreateStrategyPlanUseCase'),
  CreateStrategyPlanUseCase: jest.fn().mockImplementation(() => ({ execute: strategy })),
}))
jest.mock('@/application/agent/strategy/goal-sources', () => ({ goalDefs: jest.fn(), seasonFigures: jest.fn() }))
jest.mock('@/application/appbuilder/app-builder-services', () => ({ appBuilderAgentService: () => ({ proposeSpec }) }))
jest.mock('@/application/telegram/telegram-services', () => ({ notifyProposalCreated: jest.fn(async () => undefined) }))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn().mockImplementation(() => ({})) }))
jest.mock('@/infrastructure/db/agent/PrismaAutopilotRepository', () => ({ PrismaAutopilotRepository: jest.fn().mockImplementation(() => ({})) }))
jest.mock('@/infrastructure/db/agent/PrismaImprovementRepository', () => ({ PrismaImprovementRepository: jest.fn().mockImplementation(() => ({})) }))
jest.mock('@/infrastructure/db/agent/PrismaStrategyPlanRepository', () => ({ PrismaStrategyPlanRepository: jest.fn().mockImplementation(() => ({})) }))
jest.mock('@/infrastructure/db/agent/PrismaAgentRunRepository', () => ({
  PrismaAgentRunRepository: jest.fn().mockImplementation(() => ({ existsForHtx: async () => true })),
}))

import { POST as postProposal } from '@/app/api/internal/agent/proposals/route'
import { POST as postImprovement } from '@/app/api/internal/agent/improvements/route'
import { POST as postStrategy } from '@/app/api/internal/agent/strategy/plans/route'
import { POST as postSpec } from '@/app/api/internal/agent/app-builder/requests/[id]/spec/route'
import { evidenceDigest } from '@/domain/agent/evidence'

const GATEWAY = 'gw-sec'
const REQUEST_ID = '00000000-0000-4000-8000-0000000000f1'
const proposalBody = {
  run_id: '00000000-0000-4000-8000-0000000000e1',
  agent: 'bulletin',
  kind: 'bulletin.publish',
  payload: { title: 'Tin', body: 'Nội dung' },
  reason_vi: 'Đăng tin',
  evidence: { rows: [], sha256: evidenceDigest([]) },
}

const send = (handler: (req: Request, ctx?: unknown) => Promise<Response>, headers: Record<string, string>, body: unknown = proposalBody) =>
  handler(new Request('http://web/api/internal/agent/x', { method: 'POST', headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id: REQUEST_ID }) })

const routes: [string, (req: Request, ctx?: unknown) => Promise<Response>, jest.Mock][] = [
  ['proposals', postProposal, created],
  ['improvements', postImprovement, improvement],
  ['strategy plans', postStrategy, strategy],
  ['app-builder spec', postSpec, proposeSpec],
]

describe('the agent-origin routes without an agent token', () => {
  const previous = process.env.DXOS_INTERNAL_GATEWAY_SECRET
  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DXOS_INTERNAL_GATEWAY_SECRET = GATEWAY
  })
  afterAll(() => {
    if (previous === undefined) delete process.env.DXOS_INTERNAL_GATEWAY_SECRET
    else process.env.DXOS_INTERNAL_GATEWAY_SECRET = previous
  })

  it.each(routes)('%s: no bearer token answers 401 and creates nothing', async (_name, handler, useCase) => {
    const res = await send(handler, { 'x-dxos-gateway': GATEWAY })
    expect(res.status).toBe(401)
    expect(useCase).not.toHaveBeenCalled()
  })

  it.each(routes)('%s: a token the verifier refuses answers 401 and creates nothing', async (_name, handler, useCase) => {
    const res = await send(handler, { 'x-dxos-gateway': GATEWAY, authorization: 'Bearer bad-tok' })
    expect(res.status).toBe(401)
    expect(useCase).not.toHaveBeenCalled()
  })

  it.each(routes)('%s: a good token without the gateway header answers 403 and creates nothing', async (_name, handler, useCase) => {
    const res = await send(handler, { authorization: 'Bearer good-tok' })
    expect(res.status).toBe(403)
    expect(useCase).not.toHaveBeenCalled()
  })

  // The twin: the same request with a good token and the gateway header is accepted.
  it('proposals: a good token creates the proposal', async () => {
    const res = await send(postProposal, { 'x-dxos-gateway': GATEWAY, authorization: 'Bearer good-tok' })
    expect(res.status).toBe(201)
    expect(created).toHaveBeenCalledTimes(1)
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ htxCode: 'TC', origin: 'agent' }))
  })

  it('improvements: a good token reaches the use case', async () => {
    improvement.mockResolvedValueOnce({ deduped: true })
    const body = { week: '2026-11-30', kind: 'process', metric_key: 'm', title_vi: 'Tiêu đề', rationale_vi: 'Lý do', baseline: 1, evidence: {} }
    const res = await send(postImprovement, { 'x-dxos-gateway': GATEWAY, authorization: 'Bearer good-tok' }, body)
    expect(res.status).toBe(200)
    expect(improvement).toHaveBeenCalledWith('TC', expect.objectContaining({ metric_key: 'm' }))
  })

  it('strategy plans: a good token reaches the use case', async () => {
    strategy.mockResolvedValueOnce({ existing: true })
    const body = { season: '2026-Q4', goals: [], priorities: [], initiatives: [] }
    const res = await send(postStrategy, { 'x-dxos-gateway': GATEWAY, authorization: 'Bearer good-tok' }, body)
    expect(res.status).toBe(200)
    expect(strategy).toHaveBeenCalledWith('TC', expect.objectContaining({ season: '2026-Q4' }))
  })

  it('app-builder spec: a good token reaches the service', async () => {
    proposeSpec.mockResolvedValueOnce('prop-2')
    const res = await send(postSpec, { 'x-dxos-gateway': GATEWAY, authorization: 'Bearer good-tok' }, {})
    expect(res.status).toBe(201)
    expect(proposeSpec).toHaveBeenCalledWith('TC', REQUEST_ID, {})
  })
})

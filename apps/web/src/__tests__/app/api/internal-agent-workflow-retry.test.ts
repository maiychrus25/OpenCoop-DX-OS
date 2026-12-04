/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

const mockRequireAgentCaller = jest.fn()
jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: (...a: unknown[]) => mockRequireAgentCaller(...a) }))
const mockFindApp = jest.fn()
jest.mock('@/lib/api/internal-workflow-auth', () => ({
  defaultWorkflowCallerDeps: { findApp: (id: string) => mockFindApp(id) },
  resolveWorkflowHtx: async (_app: string, htxCode: string) => ({ htxCode, htxProfileId: 'htx' }),
}))
const mockDueRuns = jest.fn()
const mockClaim = jest.fn()
const mockFinish = jest.fn()
jest.mock('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore', () => ({
  PostgresWorkflowCoreStore: jest.fn().mockImplementation(() => ({
    dueRuns: (...a: unknown[]) => mockDueRuns(...a),
    claim: (...a: unknown[]) => mockClaim(...a),
    finish: (...a: unknown[]) => mockFinish(...a),
  })),
}))
jest.mock('@/infrastructure/apps/CoreAppNotifier', () => ({ CoreAppNotifier: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresChatSessionRepository', () => ({ PostgresChatSessionRepository: jest.fn() }))
jest.mock('@/infrastructure/db/telegram/PrismaTelegramRepository', () => ({ PrismaTelegramRepository: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }))

import { POST } from '@/app/api/internal/agent/workflow-runs/retry-due/route'

const call = (body: unknown) => POST(new Request('http://web/api/internal/agent/workflow-runs/retry-due', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({}) })

beforeEach(() => {
  jest.clearAllMocks()
  mockRequireAgentCaller.mockResolvedValue({ htxCode: 'TC' })
  mockDueRuns.mockResolvedValue([])
  mockFindApp.mockResolvedValue({ manifest: { workflows: [] } })
  mockClaim.mockResolvedValue({ attempt: 2, effectsDone: 0 })
  mockFinish.mockResolvedValue(true)
})
afterEach(() => void delete process.env.DXOS_WORKFLOW_RETRY)

describe('POST /api/internal/agent/workflow-runs/retry-due', () => {
  it('retry-due answers 404 when the switch is off, before any token or database read', async () => {
    for (const value of [undefined, '', '0', 'false']) {
      if (value === undefined) delete process.env.DXOS_WORKFLOW_RETRY
      else process.env.DXOS_WORKFLOW_RETRY = value
      expect((await call({})).status).toBe(404)
    }
    expect(mockRequireAgentCaller).not.toHaveBeenCalled()
    expect(mockDueRuns).not.toHaveBeenCalled()
  })

  it("retry-due only sees runs of the caller's cooperative", async () => {
    process.env.DXOS_WORKFLOW_RETRY = '1'
    const res = await call({ htx_code: 'XX', limit: 7 })
    expect(res.status).toBe(200)
    expect(mockDueRuns).toHaveBeenCalledWith('TC', 7) // the token's cooperative, never the body's
    expect(await res.json()).toEqual({ data: { picked: 0, results: [] } })
  })

  it('defaults the limit to 20, refuses one above 50, and passes the agent-token refusal through', async () => {
    process.env.DXOS_WORKFLOW_RETRY = 'true'
    await call({})
    expect(mockDueRuns).toHaveBeenCalledWith('TC', 20)
    expect((await call({ limit: 51 })).status).toBe(400)
    expect((await call({ limit: 0 })).status).toBe(400)
    mockRequireAgentCaller.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'UnauthorizedError' }))
    expect((await call({})).status).toBeGreaterThanOrEqual(401)
  })

  it('answers what each picked run came to', async () => {
    process.env.DXOS_WORKFLOW_RETRY = '1'
    mockDueRuns.mockResolvedValue([{ op: 'care.daily_digest', htxCode: 'TC', subject: 'digest', day: '2026-11-30', eventId: null, appId: 'gone' }])
    mockFindApp.mockResolvedValue(null) // the app was removed since the failure
    expect(await (await call({})).json()).toEqual({ data: { picked: 1, results: [{ op: 'care.daily_digest', day: '2026-11-30', status: 'skipped' }] } })
  })
})

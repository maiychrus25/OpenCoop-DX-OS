/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { POST } from '@/app/api/internal/agent/sessions/retention/route'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'

const deleteMessagesOlderThan = jest.fn()
const deleteFinishedBefore = jest.fn()
const holdFindMany = jest.fn()

jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { legalHold: { findMany: (...a: unknown[]) => holdFindMany(...a) } } }))
jest.mock('@/infrastructure/db/agent/PostgresChatSessionRepository', () => ({
  PostgresChatSessionRepository: jest.fn(() => ({ deleteMessagesOlderThan: (...a: unknown[]) => deleteMessagesOlderThan(...a) })),
}))
jest.mock('@/infrastructure/db/agent/PostgresCareRequestRepository', () => ({
  PostgresCareRequestRepository: jest.fn(() => ({ deleteFinishedBefore: (...a: unknown[]) => deleteFinishedBefore(...a) })),
}))

const run = () => POST(new Request('http://web/api/internal/agent/sessions/retention', { method: 'POST' }), undefined)

beforeEach(() => {
  jest.clearAllMocks()
  ;(requireAgentCaller as jest.Mock).mockResolvedValue({ htxCode: 'ST', roles: ['agent'] })
  deleteMessagesOlderThan.mockResolvedValue(7)
  deleteFinishedBefore.mockResolvedValue(3)
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('POST /api/internal/agent/sessions/retention and the legal hold', () => {
  it('switch off: both purges run, the answer has exactly the old two numbers, no hold is read', async () => {
    const res = await run()
    expect(await res.json()).toEqual({ data: { deleted: 7, care_requests_deleted: 3 } })
    expect(holdFindMany).not.toHaveBeenCalled()
  })

  it('switch on, no hold on the cooperative: both purges run; the answer says 0 skipped; one hold query', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([])
    expect(await (await run()).json()).toEqual({ data: { deleted: 7, care_requests_deleted: 3, held_cooperatives_skipped: 0 } })
    expect(holdFindMany).toHaveBeenCalledTimes(1)
  })

  it('switch on, the cooperative is held: neither purge runs and the answer counts one cooperative skipped', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([{ htx_profile: { htx_code: 'ST' } }])
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { deleted: 0, care_requests_deleted: 0, held_cooperatives_skipped: 1 } })
    expect(deleteMessagesOlderThan).not.toHaveBeenCalled()
    expect(deleteFinishedBefore).not.toHaveBeenCalled()
  })

  it('switch on, the hold lookup fails: the run is skipped (nothing deleted) and the answer says so', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockRejectedValue(new Error('db down'))
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { deleted: 0, care_requests_deleted: 0, held_cooperatives_skipped: 0, hold_check_failed: true } })
    expect(deleteMessagesOlderThan).not.toHaveBeenCalled()
    expect(deleteFinishedBefore).not.toHaveBeenCalled()
  })
})

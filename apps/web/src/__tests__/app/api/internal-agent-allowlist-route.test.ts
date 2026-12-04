/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The real CreateProposalUseCase behind the route: only the stores are replaced.
const create = jest.fn()
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({
  PrismaProposalRepository: jest.fn().mockImplementation(() => ({ create, createdSince: jest.fn(async () => false) })),
}))
jest.mock('@/infrastructure/db/agent/PrismaAutopilotRepository', () => ({ PrismaAutopilotRepository: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PrismaAgentRunRepository', () => ({
  PrismaAgentRunRepository: jest.fn().mockImplementation(() => ({ existsForHtx: async () => true })),
}))
jest.mock('@/application/telegram/telegram-services', () => ({ notifyProposalCreated: jest.fn(async () => undefined) }))
jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn(async () => ({ sub: 'sa', azp: 'dxos-agent-tc', htxCode: 'TC', roles: ['agent'] })) }))

import { POST as postProposal } from '@/app/api/internal/agent/proposals/route'
import { evidenceDigest } from '@/domain/agent/evidence'

const post = (b: unknown) => postProposal(new Request('http://web/api/internal/agent/proposals', { method: 'POST', body: JSON.stringify(b) }), undefined)

it('a refused (agent, kind) pair answers 400 AGENT_KIND_NOT_ALLOWED and creates no proposal', async () => {
  const res = await post({
    run_id: '00000000-0000-4000-8000-0000000000e1',
    agent: 'bulletin',
    kind: 'miniapp.install',
    payload: { app_id: 'tea-shop' },
    reason_vi: 'Cài app',
    evidence: { rows: [], sha256: evidenceDigest([]) },
  })
  expect(res.status).toBe(400)
  expect((await res.json()).error.message).toBe('AGENT_KIND_NOT_ALLOWED')
  expect(create).not.toHaveBeenCalled()
})

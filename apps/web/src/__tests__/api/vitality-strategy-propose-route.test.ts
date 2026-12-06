/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// Workspace layer: a signed-in manager's click on the Vitality button never creates a proposal (Core WP19-03 N11: nothing from a session
// route may write the agent's origin). The real use case runs; only the data sources are replaced.

import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { POST } from '@/app/api/vitality/strategy-propose/route'

const proposalCreate = jest.fn()
const runStart = jest.fn()
const planInsert = jest.fn()
const rawQuery = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/auth/core-token', () => ({ getCoreToken: jest.fn().mockResolvedValue(null) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { htxProfile: { findUnique: async () => ({ name: 'HTX thử' }) }, $queryRaw: (...a: unknown[]) => rawQuery(...a), $executeRaw: (...a: unknown[]) => rawQuery(...a), $transaction: (...a: unknown[]) => rawQuery(...a) },
}))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: class { create = proposalCreate } }))
jest.mock('@/infrastructure/db/agent/PrismaAgentRunRepository', () => ({ PrismaAgentRunRepository: class { start = runStart } }))
jest.mock('@/infrastructure/db/agent/PrismaStrategyPlanRepository', () => ({
  PrismaStrategyPlanRepository: class {
    adoptedFor = async () => null
    insertDraftIfNone = planInsert
  },
}))
jest.mock('@/infrastructure/db/vitality/PostgresOrganizationVitalityReader', () => ({
  PostgresOrganizationVitalityReader: class {
    read = async () => ({
      finance: { hasData: true, income30dVnd: 100, expense30dVnd: 50, netCashflow30dVnd: 50, postingCount30d: 3, overdueSettlements: 0 },
      people: { hasData: true, activeMembers: 4, totalMembers: 4, linkedAccounts: 4, departmentCount: 2 },
      operations: { hasData: true, totalAssets: 2, assignedAssets: 1, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 5, totalOpsRecords30d: 5 },
      market: { hasData: true, salesCount30d: 5, prevSalesCount30d: 4, customerSessions30d: 1, unattendedHandoffs: 0 },
      governance: { hasData: true, proposalsDecided30d: 3, proposalsApproved30d: 3, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: 2 },
    })
  },
}))

const post = () => POST(new Request('http://x/api/vitality/strategy-propose', { method: 'POST' }), {})

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_VITALITY_API_KEY
  delete process.env.ANTHROPIC_API_KEY
})

describe('POST /api/vitality/strategy-propose', () => {
  it('401 without a session, and nothing is read or written', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)
    const res = await post()
    expect(res.status).toBe(401)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(proposalCreate).not.toHaveBeenCalled()
    expect(rawQuery).not.toHaveBeenCalled()
  })

  it('403 for a signed-in user who is not a manager', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u2' } })
    ;(requireTenant as jest.Mock).mockResolvedValue({ role: 'officer', htxCode: 'DN' })
    expect((await post()).status).toBe(403)
    expect(proposalCreate).not.toHaveBeenCalled()
  })

  it('a manager gets a draft for display; no proposal, run or plan row is created, nothing is superseded, no proposal id comes back', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1' } })
    ;(requireTenant as jest.Mock).mockResolvedValue({ role: 'manager', htxCode: 'DN' })
    const res = await post()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.pendingProposalId).toBeNull()
    expect(data.draftPlan).toMatchObject({ status: 'draft', proposalId: null })
    expect(proposalCreate).not.toHaveBeenCalled()
    expect(runStart).not.toHaveBeenCalled()
    expect(planInsert).not.toHaveBeenCalled()
    expect(rawQuery).not.toHaveBeenCalled() // no transaction, no UPDATE (the old supersede step), no read of proposals
  })
})

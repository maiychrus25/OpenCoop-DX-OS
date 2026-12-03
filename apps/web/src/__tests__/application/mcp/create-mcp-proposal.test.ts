/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { appActionCatalog } from '@/application/agent/app-actions/default-app-actions'
import { createMcpProposal } from '@/application/mcp/CreateMcpProposal'
import { evidenceDigest } from '@/domain/agent/evidence'
import { EVIDENCE_LOADERS } from '@/application/agent/actions/journal-evidence'
import { ForbiddenError, PolicyBlockedError } from '@/domain/errors'

const repoCreate = jest.fn()
const evidenceFor = jest.fn()
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn(() => ({ create: repoCreate, createdSince: jest.fn(async () => false) })) }))
jest.mock('@/application/agent/evidence-for-subjects', () => ({ evidenceForSubjects: (...a: unknown[]) => evidenceFor(...a) }))

describe('createMcpProposal and money kinds', () => {
  const CASES = [
    ['ticket.void', { ticket_id: 't1', reason: 'Cân nhầm hộ' }, 'fresh_leaf_tickets', 't1'],
    ['settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'CASH', ref: 'TM-1' }, 'member_settlements', 'l1'],
    ['ledger.adjust', { household_id: 'h1', amount_vnd: '-9000', reason: 'Sửa số dư sai' }, 'households', 'h1'],
  ] as const
  const saved = { ...EVIDENCE_LOADERS }
  afterEach(() => { Object.assign(EVIDENCE_LOADERS, saved); jest.clearAllMocks() })

  it.each(CASES)('%s: a manager cannot create it through MCP, nothing is stored', async (kind, payload, table, id) => {
    const rows = [{ table, id, sha256: 'x' }]
    evidenceFor.mockResolvedValue({ rows, sha256: evidenceDigest(rows) })
    Object.assign(EVIDENCE_LOADERS, { [table]: jest.fn(async () => ({})) })
    await expect(
      createMcpProposal({ userId: 'm1', role: 'manager', htxCode: 'TC', htxProfileId: 'h' }, { kind, payload: { ...payload }, reasonVi: 'x' })
    ).rejects.toThrow(PolicyBlockedError)
    expect(repoCreate).not.toHaveBeenCalled()
  })
})

describe('createMcpProposal', () => {
  it('refuses an accountant even for a kind that lists accountant: creating stays with manager and officer', async () => {
    jest.spyOn(appActionCatalog, 'find').mockReturnValue({ kind: 'app.ledger.settlement.issue', origins: ['agent', 'user'], approverRoles: ['accountant', 'manager'], money: true } as never)
    await expect(
      createMcpProposal({ userId: 'a1', role: 'accountant', htxCode: 'TC', htxProfileId: 'h' }, { kind: 'app.ledger.settlement.issue', payload: {}, reasonVi: 'x' })
    ).rejects.toThrow(ForbiddenError)
    jest.restoreAllMocks()
  })
})

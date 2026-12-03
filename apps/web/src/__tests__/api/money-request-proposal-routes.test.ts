/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import * as mine from '@/app/api/agent/proposals/mine/route'
import * as detail from '@/app/api/agent/proposals/[id]/route'
import * as withdraw from '@/app/api/agent/proposals/[id]/withdraw/route'
import type { Proposal } from '@/domain/agent/proposal'

const ID = '00000000-0000-0000-0000-000000000001'
const repo = { list: jest.fn(), findById: jest.fn(), markRejected: jest.fn() }
const written = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn(() => repo) }))
jest.mock('@/infrastructure/db/agent/PrismaMoneyRequestReader', () => ({ isMoneyRequestWritten: (...a: unknown[]) => written(...a) }))
jest.mock('@/application/agent/journal-subjects', () => ({ loadJournalSubjects: jest.fn(async () => new Map()), journalEntryIds: () => [] }))
jest.mock('@/application/agent/autopilot/manager-activity', () => ({ touchManagerActivity: jest.fn() }))
jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))

const signIn = (userId: string, role: string) => {
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode: 'TC', htxProfileId: 'htx-tc', userName: userId })
  ;(auth as jest.Mock).mockResolvedValue({ user: { id: userId, name: userId } })
}
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) })
const req = (method = 'GET') => new Request('http://x', { method })

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: ID, htxCode: 'TC', runId: null, agent: 'assistant', kind: 'ticket.void', payload: { ticket_id: 't1', reason: 'Cân nhầm hộ' },
    reasonVi: 'x', evidence: { rows: [], sha256: '' }, confidence: null, risk: 'high', status: 'proposed', origin: 'user', requestedBy: 'acc-1',
    requestedByName: 'Kế toán', requestedByRole: 'accountant', dedupeKey: 'k', createdAt: new Date('2026-12-04T00:00:00Z'),
    expiresAt: new Date('2099-01-01T00:00:00Z'), decidedBy: null, decidedByName: null, decidedAt: null, decisionChannel: null,
    decisionNote: null, editedPayload: null, executedAt: null, result: null, ...overrides,
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  written.mockResolvedValue(false)
})

describe('GET /api/agent/proposals/mine', () => {
  it('lists only my money requests (filtered in the query by requester and kinds), with the derived status', async () => {
    signIn('acc-1', 'accountant')
    repo.list.mockResolvedValue([
      proposal({ id: 'a', expiresAt: new Date('2020-01-01T00:00:00Z') }),
      proposal({ id: 'b', status: 'approved', decidedByName: 'Quản lý', decidedAt: new Date('2026-12-04T01:00:00Z') }),
      proposal({ id: 'c', status: 'rejected', decisionNote: 'Sai phiếu', decidedByName: 'Quản lý' }),
    ])
    written.mockImplementation(async (p: Proposal) => p.id === 'b')
    const res = await mine.GET(req(), {})
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(repo.list).toHaveBeenCalledWith('TC', expect.objectContaining({
      requestedBy: 'acc-1', includeLapsed: true, kinds: expect.arrayContaining(['ticket.void', 'settlement.payout', 'ledger.adjust']),
    }))
    expect(data.map((r: { id: string; status: string }) => [r.id, r.status])).toEqual([['a', 'expired'], ['b', 'executed'], ['c', 'rejected']])
    expect(data[2]).toMatchObject({ decision_note: 'Sai phiếu', decided_by_name: 'Quản lý', title_vi: 'Huỷ phiếu cân' })
    expect(JSON.stringify(data)).not.toMatch(/dedupe|source_ref|evidence/i)
  })
})

describe('GET /api/agent/proposals/[id]', () => {
  it('the accountant who sent a money request can read it, with the derived status', async () => {
    signIn('acc-1', 'accountant')
    repo.findById.mockResolvedValue(proposal({ expiresAt: new Date('2020-01-01T00:00:00Z') }))
    const res = await detail.GET(req(), ctx())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: ID, kind: 'ticket.void', status: 'expired' })
  })

  it('another accountant gets 404 (they never learn it exists)', async () => {
    signIn('acc-2', 'accountant')
    repo.findById.mockResolvedValue(proposal())
    expect((await detail.GET(req(), ctx())).status).toBe(404)
  })

  it('a manager (an approver) reads it too', async () => {
    signIn('mgr-2', 'manager')
    repo.findById.mockResolvedValue(proposal())
    expect((await detail.GET(req(), ctx())).status).toBe(200)
  })

  it('a requester reads only money requests of their own: an accountant asking about another kind they sent still gets 404', async () => {
    signIn('acc-1', 'accountant')
    repo.findById.mockResolvedValue(proposal({ kind: 'harvest.approve' }))
    expect((await detail.GET(req(), ctx())).status).toBe(404)
  })
})

describe('POST /api/agent/proposals/[id]/withdraw', () => {
  it('the sender withdraws: 200 and a rejection with the fixed note', async () => {
    signIn('acc-1', 'accountant')
    repo.findById.mockResolvedValue(proposal())
    repo.markRejected.mockResolvedValue(proposal({ status: 'rejected' }))
    const res = await withdraw.POST(req('POST'), ctx())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: ID, status: 'rejected' } })
    expect(repo.markRejected).toHaveBeenCalledWith('TC', ID, expect.objectContaining({ userId: 'acc-1', note: 'Người gửi rút lại' }))
  })

  it('someone else gets 404 and nothing is rejected; an approver cannot withdraw for the sender', async () => {
    signIn('mgr-2', 'manager')
    repo.findById.mockResolvedValue(proposal())
    expect((await withdraw.POST(req('POST'), ctx())).status).toBe(404)
    expect(repo.markRejected).not.toHaveBeenCalled()
  })

  it('a decided request answers 409 NOT_WITHDRAWABLE', async () => {
    signIn('acc-1', 'accountant')
    repo.findById.mockResolvedValue(proposal({ status: 'executed' }))
    const res = await withdraw.POST(req('POST'), ctx())
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('NOT_WITHDRAWABLE')
  })

  it('a bad id is 400', async () => {
    signIn('acc-1', 'accountant')
    expect((await withdraw.POST(req('POST'), ctx('nope'))).status).toBe(400)
  })
})

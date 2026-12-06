/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { actionHubSources } from '@/lib/api/action-hub'
import type { HubCaller } from '@/application/action-hub/GetActionHubUseCase'

const inboxExecute = jest.fn()
const repoList = jest.fn()
const ticketList = jest.fn()
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/application/agent/ListProposalsUseCase', () => ({ ListProposalsUseCase: jest.fn(() => ({ execute: inboxExecute })) }))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn(() => ({ list: repoList })) }))
jest.mock('@/application/agent/proposal-item', () => ({ proposalItem: jest.fn((p: { id: string; requestedBy: string | null }, tenant: { userId: string }) => ({ titleVi: `T ${p.id}`, canDecide: p.requestedBy !== tenant.userId, money: false })) }))
jest.mock('@/application/agent/action-catalog', () => ({
  ensureAppActions: jest.fn(),
  getAction: jest.fn(() => ({ humanRequest: true })),
  humanRequestKinds: jest.fn(() => ['settlement.payout', 'ticket.void', 'ledger.adjust']),
}))
jest.mock('@/lib/api/staff-tasks', () => ({ staffTaskService: jest.fn() }))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn() }))
jest.mock('@/application/care/care-services', () => ({ careTicketOps: jest.fn(() => ({ list: ticketList })) }))

const caller = (role: HubCaller['role']): HubCaller => ({ userId: 'u-1', role, htxCode: 'TC', htxProfileId: 'htx-tc' })
const proposal = (id: string, requestedBy: string | null) => ({ id, kind: 'settlement.payout', requestedBy, createdAt: new Date('2026-12-02T00:00:00Z') })

beforeEach(() => jest.clearAllMocks())

describe('actionHubSources.proposals', () => {
  it('an accountant also reads their own open human requests, as /api/agent/proposals/mine does, merged by id', async () => {
    inboxExecute.mockResolvedValue([proposal('inbox', 'u-9'), proposal('both', 'u-1')])
    repoList.mockResolvedValue([proposal('both', 'u-1'), proposal('mine', 'u-1')])
    const rows = await actionHubSources().proposals(caller('accountant'))
    expect(repoList).toHaveBeenCalledWith('TC', { requestedBy: 'u-1', kinds: ['settlement.payout', 'ticket.void', 'ledger.adjust'], statuses: ['proposed'], limit: 100 })
    expect(rows.map((r) => [r.id, r.canDecide, r.ownRequest])).toEqual([['inbox', true, false], ['both', false, true], ['mine', false, true]])
    expect(rows.every((r) => r.money)).toBe(true)
  })

  it.each(['manager', 'officer'] as const)('a %s reads only the inbox', async (role) => {
    inboxExecute.mockResolvedValue([proposal('inbox', 'u-9')])
    expect((await actionHubSources().proposals(caller(role))).map((r) => r.id)).toEqual(['inbox'])
    expect(repoList).not.toHaveBeenCalled()
  })
})

describe('actionHubSources.careTickets', () => {
  const item = (id: string) => ({ id, sessionId: `s-${id}`, openedAt: '2026-12-01T00:00:00.000Z', ownerUserId: 'u-1', dataStatus: 'real' })

  it('merges the two levels (breached wins), carries the ticket data status, and says more when a page was full', async () => {
    ticketList.mockResolvedValueOnce({ items: [item('a')], nextCursor: '50' }).mockResolvedValueOnce({ items: [item('a'), item('b')], nextCursor: null })
    const out = await actionHubSources().careTickets(caller('officer'))
    expect(out.tickets.map((t) => [t.id, t.level, t.dataStatus])).toEqual([['a', 'breached', 'real'], ['b', 'warning', 'real']])
    expect(out.more).toBe(true)
  })

  it('is not partial when neither page was full', async () => {
    ticketList.mockResolvedValue({ items: [], nextCursor: null })
    expect((await actionHubSources().careTickets(caller('manager'))).more).toBe(false)
  })
})

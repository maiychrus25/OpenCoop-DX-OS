/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))

import { CreateMoneyRequestUseCase } from '@/application/agent/CreateMoneyRequestUseCase'
import { derivedRequestStatus } from '@/application/agent/money-request-status'
import { WITHDRAW_NOTE, WithdrawMoneyRequestUseCase } from '@/application/agent/WithdrawMoneyRequestUseCase'
import { canonicalJson } from '@/domain/agent/evidence'
import type { Proposal } from '@/domain/agent/proposal'
import { ConflictError, NotFoundError, PolicyBlockedError } from '@/domain/errors'

const accountant = { userId: 'acc-1', role: 'accountant' as const, htxCode: 'TC', htxProfileId: 'htx-tc', userName: 'Kế toán' }
const manager = { ...accountant, userId: 'mgr-1', role: 'manager' as const, userName: 'Quản lý' }
const farmer = { ...accountant, userId: 'f-1', role: 'farmer' as never }

const loaders = {
  fresh_leaf_tickets: jest.fn(async (_h: string, id: string) => (id === 't1' ? { id: 't1', status: 'VALID' } : null)),
  member_settlements: jest.fn(async (_h: string, id: string) => (id === 'l1' ? { id: 'l1', payable_vnd: '100' } : null)),
  households: jest.fn(async (_h: string, id: string) => (id === 'hh1' ? { id: 'hh1', ledger_balance_vnd: '0' } : null)),
}

function fakeRepo() {
  const open: Proposal[] = []
  return {
    open,
    create: jest.fn(async (input: { kind: string; dedupeKey: string }) => {
      if (open.some((p) => p.kind === input.kind && p.dedupeKey === input.dedupeKey)) return null
      const row = { id: `00000000-0000-0000-0000-00000000000${open.length + 1}`, kind: input.kind, dedupeKey: input.dedupeKey } as Proposal
      open.push(row)
      return { id: row.id }
    }),
    createdSince: jest.fn(async () => false),
    list: jest.fn(async () => open),
  }
}

const PAYLOADS = {
  'ticket.void': { ticket_id: 't1', reason: 'Cân nhầm hộ' },
  'settlement.payout': { period_id: 'p1', line_id: 'l1', method: 'CASH' },
  'ledger.adjust': { household_id: 'hh1', amount_vnd: '-5000', reason: 'Sửa số dư sai' },
} as const

describe.each(Object.keys(PAYLOADS) as (keyof typeof PAYLOADS)[])('CreateMoneyRequestUseCase %s', (kind) => {
  it.each([accountant, manager])('a $role stores one user-origin request with evidence and the requester named', async (tenant) => {
    const repo = fakeRepo()
    const { proposalId } = await new CreateMoneyRequestUseCase(repo as never, loaders as never).execute({ tenant, userName: tenant.userName, kind, payload: PAYLOADS[kind] })
    expect(proposalId).toBeTruthy()
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({
      kind, origin: 'user', agent: 'assistant', requestedBy: tenant.userId, requestedByName: tenant.userName, requestedByRole: tenant.role,
      channel: 'web', replyChannel: null, sourceRef: null, reasonVi: `Do ${tenant.userName} gửi qua web`,
    }))
    const stored = repo.create.mock.calls[0][0] as unknown as { evidence: { rows: { table: string }[] }; dedupeKey: string; subjects: string[] }
    expect(stored.evidence.rows).toHaveLength(1)
    expect(stored.dedupeKey).toBe(`${kind}:${canonicalJson(stored.subjects)}`)
  })

  it('a second click while one is open returns the open request and stores nothing new', async () => {
    const repo = fakeRepo()
    const useCase = new CreateMoneyRequestUseCase(repo as never, loaders as never)
    const first = await useCase.execute({ tenant: accountant, userName: 'K', kind, payload: PAYLOADS[kind] })
    const second = await useCase.execute({ tenant: accountant, userName: 'K', kind, payload: PAYLOADS[kind] })
    expect(second).toEqual(first)
    expect(repo.open).toHaveLength(1)
    expect(repo.list).toHaveBeenCalledWith('TC', expect.objectContaining({ statuses: ['proposed', 'approved'], kind }))
  })

  it('a subject that is not in the cooperative is a 404, nothing is stored', async () => {
    const repo = fakeRepo()
    const swap = { 'ticket.void': { ticket_id: 'zz' }, 'settlement.payout': { line_id: 'zz' }, 'ledger.adjust': { household_id: 'zz' } }[kind]
    const bad = { ...PAYLOADS[kind], ...swap }
    await expect(new CreateMoneyRequestUseCase(repo as never, loaders as never).execute({ tenant: accountant, userName: 'K', kind, payload: bad })).rejects.toBeInstanceOf(NotFoundError)
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('a farmer cannot start one (policy rbac blocks it)', async () => {
    const repo = fakeRepo()
    await expect(new CreateMoneyRequestUseCase(repo as never, loaders as never).execute({ tenant: farmer, userName: 'N', kind, payload: PAYLOADS[kind] })).rejects.toBeInstanceOf(PolicyBlockedError)
    expect(repo.create).not.toHaveBeenCalled()
  })
})

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: '00000000-0000-0000-0000-000000000001', htxCode: 'TC', runId: null, agent: 'assistant', kind: 'ticket.void', payload: PAYLOADS['ticket.void'],
    reasonVi: 'x', evidence: { rows: [], sha256: '' }, confidence: null, risk: 'high', status: 'proposed', origin: 'user', requestedBy: 'acc-1',
    dedupeKey: 'k', createdAt: new Date('2026-12-04T00:00:00Z'), expiresAt: new Date('2099-01-01T00:00:00Z'), decidedBy: null, decidedByName: null,
    decidedAt: null, decisionChannel: null, decisionNote: null, editedPayload: null, executedAt: null, result: null, ...overrides,
  }
}

describe('WithdrawMoneyRequestUseCase', () => {
  const run = (p: Proposal | null, tenant: typeof accountant | typeof manager = accountant, rejected: Proposal | null = proposal({ status: 'rejected' })) => {
    const repo = { findById: jest.fn(async () => p), markRejected: jest.fn(async () => rejected) }
    return { repo, out: new WithdrawMoneyRequestUseCase(repo).execute({ tenant, userName: 'K', proposalId: 'x', now: new Date('2026-12-05T00:00:00Z') }) }
  }

  it('the sender withdraws an open request: rejected with the fixed note, no new status', async () => {
    const { repo, out } = run(proposal())
    await out
    expect(repo.markRejected).toHaveBeenCalledWith('TC', expect.any(String), expect.objectContaining({ userId: 'acc-1', note: WITHDRAW_NOTE, editedPayload: null, channel: 'web' }))
  })

  it('someone else, a missing row and another kind of proposal are all 404 and nothing is rejected', async () => {
    for (const [p, tenant] of [[proposal(), manager], [null, accountant], [proposal({ kind: 'journal.approve' }), accountant]] as const) {
      const { repo, out } = run(p, tenant)
      await expect(out).rejects.toBeInstanceOf(NotFoundError)
      expect(repo.markRejected).not.toHaveBeenCalled()
    }
  })

  it.each(['approved', 'executed', 'rejected', 'failed', 'stale', 'expired'] as const)('a %s request cannot be withdrawn', async (status) => {
    const { repo, out } = run(proposal({ status }))
    await expect(out).rejects.toBeInstanceOf(ConflictError)
    expect(repo.markRejected).not.toHaveBeenCalled()
  })

  it('an expired open request is PROPOSAL_EXPIRED; one decided in the meantime is NOT_WITHDRAWABLE', async () => {
    const lapsed = run(proposal({ expiresAt: new Date('2026-12-04T12:00:00Z') }))
    await expect(lapsed.out).rejects.toMatchObject({ code: 'PROPOSAL_EXPIRED' })
    const raced = run(proposal(), accountant, null)
    await expect(raced.out).rejects.toMatchObject({ code: 'NOT_WITHDRAWABLE' })
  })
})

describe('derivedRequestStatus', () => {
  const now = new Date('2026-12-05T00:00:00Z')
  const never = async () => false
  const always = async () => true

  it('an open row past its time is expired, whatever the raw status says', async () => {
    expect(await derivedRequestStatus(proposal({ expiresAt: new Date('2026-12-04T00:00:00Z') }), now, never)).toBe('expired')
  })

  it('an open row within its time stays proposed and the money check is not asked', async () => {
    const written = jest.fn(always)
    expect(await derivedRequestStatus(proposal(), now, written)).toBe('proposed')
    expect(written).not.toHaveBeenCalled()
  })

  it('an approved row whose money is written is done; one whose money is not stays approved', async () => {
    expect(await derivedRequestStatus(proposal({ status: 'approved' }), now, always)).toBe('executed')
    expect(await derivedRequestStatus(proposal({ status: 'approved' }), now, never)).toBe('approved')
  })

  it('final states are returned as they are', async () => {
    for (const status of ['rejected', 'failed', 'executed', 'stale'] as const) expect(await derivedRequestStatus(proposal({ status }), now, always)).toBe(status)
  })
})

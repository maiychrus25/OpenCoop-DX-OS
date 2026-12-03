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
  member_settlements: jest.fn(async (_h: string, id: string) => (id === 'l1' ? { id: 'l1', period_id: 'p1', payable_vnd: '100', paid_at: null } : null)),
  households: jest.fn(async (_h: string, id: string) => (id === 'hh1' ? { id: 'hh1', ledger_balance_vnd: '0' } : null)),
}

function fakeRepo() {
  const open: Proposal[] = []
  return {
    open,
    create: jest.fn(async (input: { kind: string; dedupeKey: string }) => {
      if (open.some((p) => p.kind === input.kind && p.dedupeKey === input.dedupeKey)) return null
      const row = { id: `00000000-0000-0000-0000-00000000000${open.length + 1}`, kind: input.kind, dedupeKey: input.dedupeKey, status: 'proposed', requestedBy: (input as unknown as Proposal).requestedBy, payload: (input as unknown as Proposal).payload } as Proposal
      open.push(row)
      return { id: row.id }
    }),
    createdSince: jest.fn(async () => false),
    list: jest.fn(async (_h: string, f: { statuses?: string[] }) => open.filter((p) => !f.statuses || f.statuses.includes(p.status))),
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
    expect(second.proposalId).toBe(first.proposalId)
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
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

  it('a second request for the same subject with another body is refused 409 REQUEST_ALREADY_OPEN, not silently dropped', async () => {
    const repo = fakeRepo()
    const useCase = new CreateMoneyRequestUseCase(repo as never, loaders as never)
    await useCase.execute({ tenant: accountant, userName: 'K', kind, payload: PAYLOADS[kind] })
    const other = { 'ticket.void': { reason: 'Lý do khác hẳn' }, 'settlement.payout': { method: 'TRANSFER' }, 'ledger.adjust': { reason: 'Một lý do khác' } }[kind]
    const err = await useCase.execute({ tenant: accountant, userName: 'K', kind, payload: { ...PAYLOADS[kind], ...other } }).catch((e) => e)
    expect(err).toBeInstanceOf(ConflictError)
    expect(err.code).toBe('REQUEST_ALREADY_OPEN')
    expect(err.message).toMatch(/đang chờ/)
    expect(JSON.stringify(err.details)).not.toMatch(/acc-1|mgr-1|Lý do/)
  })

  it('the same body from another person is refused too, naming nothing of the first request', async () => {
    const repo = fakeRepo()
    const useCase = new CreateMoneyRequestUseCase(repo as never, loaders as never)
    await useCase.execute({ tenant: accountant, userName: 'K', kind, payload: PAYLOADS[kind] })
    const err = await useCase.execute({ tenant: manager, userName: 'Q', kind, payload: PAYLOADS[kind] }).catch((e) => e)
    expect(err).toBeInstanceOf(ConflictError)
    expect(err.code).toBe('REQUEST_ALREADY_OPEN')
    expect(err.message).not.toMatch(/Kế toán|acc-1/)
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

describe('CreateMoneyRequestUseCase refuses at request time what the switch-off path refuses at once', () => {
  const make = (over: Partial<Record<keyof typeof loaders, unknown>>) => {
    const repo = fakeRepo()
    return { repo, useCase: new CreateMoneyRequestUseCase(repo as never, { ...loaders, ...over } as never) }
  }
  const pay = { ...PAYLOADS['settlement.payout'] }

  it('a line that is already paid is 409 ALREADY_PAID', async () => {
    const { repo, useCase } = make({ member_settlements: async () => ({ id: 'l1', period_id: 'p1', payable_vnd: '100', paid_at: '2026-12-01T00:00:00.000Z' }) })
    await expect(useCase.execute({ tenant: accountant, userName: 'K', kind: 'settlement.payout', payload: pay })).rejects.toMatchObject({ code: 'ALREADY_PAID', message: 'Khoản này đã được ghi trả.' })
    expect(repo.create).not.toHaveBeenCalled()
  })

  it.each(['0', '-5'])('a payable of %s is 409 NOTHING_TO_PAY', async (payable) => {
    const { useCase } = make({ member_settlements: async () => ({ id: 'l1', period_id: 'p1', payable_vnd: payable, paid_at: null }) })
    await expect(useCase.execute({ tenant: accountant, userName: 'K', kind: 'settlement.payout', payload: pay })).rejects.toMatchObject({ code: 'NOTHING_TO_PAY', message: 'Không có khoản chi trả.' })
  })

  it('a period_id that does not match the line is 404', async () => {
    const { useCase } = make({})
    await expect(useCase.execute({ tenant: accountant, userName: 'K', kind: 'settlement.payout', payload: { ...pay, period_id: 'other' } })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('a ticket that is already voided is 409 TICKET_VOIDED', async () => {
    const { repo, useCase } = make({ fresh_leaf_tickets: async () => ({ id: 't1', status: 'VOIDED' }) })
    await expect(useCase.execute({ tenant: accountant, userName: 'K', kind: 'ticket.void', payload: PAYLOADS['ticket.void'] })).rejects.toMatchObject({ code: 'TICKET_VOIDED', message: 'Phiếu này đã được huỷ.' })
    expect(repo.create).not.toHaveBeenCalled()
  })
})

describe('a ledger adjustment whose earlier request was interrupted after the money was written', () => {
  const earlier = (over: Partial<Proposal> = {}): Proposal => proposal({
    kind: 'ledger.adjust', payload: PAYLOADS['ledger.adjust'], status: 'failed', result: { error: 'interrupted' }, requestedBy: 'acc-1', decidedAt: new Date('2026-12-04T01:00:00Z'), ...over,
  })
  const run = async (rows: Proposal[], isWritten: boolean) => {
    const repo = fakeRepo()
    repo.list.mockImplementation(async (_h: string, f: { statuses?: string[] }) => rows.filter((p) => !f.statuses || f.statuses.includes(p.status)))
    const written = jest.fn(async () => isWritten)
    const out = new CreateMoneyRequestUseCase(repo as never, loaders as never, written).execute({ tenant: accountant, userName: 'K', kind: 'ledger.adjust', payload: PAYLOADS['ledger.adjust'] })
    return { repo, written, out }
  }

  it('is refused 409 REQUEST_ALREADY_DONE when that money is written', async () => {
    const { repo, out } = await run([earlier()], true)
    await expect(out).rejects.toMatchObject({ code: 'REQUEST_ALREADY_DONE', message: 'Đề nghị trước đó đã được thực hiện. Vui lòng kiểm tra sổ cái; nếu đây là một khoản mới, hãy ghi lý do khác.' })
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('is stored when the earlier money was not written, was not interrupted, or was another household/amount/reason', async () => {
    for (const [rows, w] of [
      [[earlier()], false],
      [[earlier({ result: { error: 'Phiếu đã vào kỳ' } })], true],
      [[earlier({ payload: { ...PAYLOADS['ledger.adjust'], amount_vnd: '-1' } })], true],
      [[earlier({ payload: { ...PAYLOADS['ledger.adjust'], household_id: 'hh9' } })], true],
      [[earlier({ payload: { ...PAYLOADS['ledger.adjust'], reason: 'Lý do khác nữa' } })], true],
    ] as const) {
      const { repo, out } = await run([...rows], w)
      await expect(out).resolves.toMatchObject({ created: true })
      expect(repo.create).toHaveBeenCalledTimes(1)
    }
  })

  it('is not asked for the other two kinds', async () => {
    const repo = fakeRepo()
    const written = jest.fn(async () => true)
    await new CreateMoneyRequestUseCase(repo as never, loaders as never, written).execute({ tenant: accountant, userName: 'K', kind: 'ticket.void', payload: PAYLOADS['ticket.void'] })
    expect(written).not.toHaveBeenCalled()
  })
})

describe('derivedRequestStatus for an interrupted request', () => {
  const now = new Date('2026-12-05T00:00:00Z')
  it.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s: failed as interrupted with the money written reads as done; not written stays failed', async (kind) => {
    const p = proposal({ kind, status: 'failed', result: { error: 'interrupted' } })
    expect(await derivedRequestStatus(p, now, async () => true)).toBe('executed')
    expect(await derivedRequestStatus(p, now, async () => false)).toBe('failed')
  })
  it('a failed request with any other error is never turned into done', async () => {
    const written = jest.fn(async () => true)
    expect(await derivedRequestStatus(proposal({ status: 'failed', result: { error: 'Phiếu đã vào kỳ' } }), now, written)).toBe('failed')
    expect(written).not.toHaveBeenCalled()
  })
})

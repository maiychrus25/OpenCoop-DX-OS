/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))

import { ACTION_CATALOG } from '@/application/agent/action-catalog'
import { demoSelfApproval } from '@/application/agent/policy/demo-self-approval'
import { DecideProposalUseCase, DEMO_NOTE_PREFIX, EMERGENCY_NOTE_PREFIX } from '@/application/agent/DecideProposalUseCase'
import { canonicalJson, evidenceDigest, sha256Hex } from '@/domain/agent/evidence'
import type { DecisionChannel, Proposal } from '@/domain/agent/proposal'

const KINDS = ['ticket.void', 'settlement.payout', 'ledger.adjust'] as const
type Kind = (typeof KINDS)[number]
const PAYLOADS: Record<Kind, Record<string, unknown>> = {
  'ticket.void': { ticket_id: 't1', reason: 'Cân nhầm hộ' },
  'settlement.payout': { period_id: 'p1', line_id: 'l1', method: 'CASH' },
  'ledger.adjust': { household_id: 'hh1', amount_vnd: '-40000', reason: 'Sửa số dư sai' },
}
const TABLES: Record<Kind, string> = { 'ticket.void': 'fresh_leaf_tickets', 'settlement.payout': 'member_settlements', 'ledger.adjust': 'households' }
const SUBJECT: Record<Kind, string> = { 'ticket.void': 't1', 'settlement.payout': 'l1', 'ledger.adjust': 'hh1' }
const values = { id: 'row', n: 1 }

const tenantOf = (userId: string, role: 'manager' | 'accountant' = 'manager') => ({ userId, role, htxCode: 'TC', htxProfileId: 'htx-tc' })

function proposalOf(kind: Kind, requestedBy = 'A'): Proposal {
  const rows = [{ table: TABLES[kind], id: SUBJECT[kind], sha256: sha256Hex(canonicalJson(values)) }]
  return {
    id: '00000000-0000-0000-0000-000000000001', htxCode: 'TC', runId: null, agent: 'assistant', kind, payload: PAYLOADS[kind],
    reasonVi: 'Do A gửi qua web', evidence: { rows, sha256: evidenceDigest(rows) }, confidence: null, risk: 'high', status: 'proposed',
    origin: 'user', requestedBy, requestedByName: 'A', requestedByRole: 'manager', dedupeKey: 'k',
    createdAt: new Date('2026-12-04T00:00:00Z'), expiresAt: new Date('2099-12-31T00:00:00Z'), decidedBy: null, decidedByName: null,
    decidedAt: null, decisionChannel: null, decisionNote: null, editedPayload: null, executedAt: null, result: null,
  }
}

function setup(kind: Kind, requestedBy = 'A', stepUp?: () => Promise<void>) {
  const p = proposalOf(kind, requestedBy)
  const repo = {
    findById: jest.fn(async () => p),
    claim: jest.fn(async () => ({ ...p, status: 'approved' as const })),
    markRejected: jest.fn(), markStale: jest.fn(async () => true), markExpired: jest.fn(),
    markExecuted: jest.fn(async () => undefined), markFailed: jest.fn(async () => undefined),
  }
  const execute = jest.fn(async () => ({ done: true }))
  const loaders = { [TABLES[kind]]: jest.fn(async () => values) }
  const useCase = new DecideProposalUseCase(repo as never, loaders as never, execute, undefined, undefined, undefined, undefined, stepUp)
  const decide = (tenant: ReturnType<typeof tenantOf>, channel: DecisionChannel = 'web', note?: string, decision: 'approve' | 'reject' = 'approve') =>
    useCase.execute({ proposalId: p.id, tenant, userName: tenant.userId, decision, channel, note })
  return { repo, execute, decide }
}

const KEYS = ['DXOS_MONEY_STEP_UP', 'DXOS_TWO_PERSON_MONEY', 'DXOS_EMERGENCY_SELF_APPROVAL', 'DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND', 'DXOS_DEMO_REALM', 'DXOS_DEMO_SELF_APPROVAL']
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] }
})
afterEach(() => {
  jest.restoreAllMocks()
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
})

const REASON = 'Bản demo, thử luồng chi tiền'
const SWITCHES = ['DXOS_TWO_PERSON_MONEY', 'DXOS_DEMO_REALM', 'DXOS_DEMO_SELF_APPROVAL'] as const

describe.each(KINDS)('%s: the demo self-approval', (kind) => {
  const enable = (...names: string[]) => { for (const n of names) process.env[n] = '1' }
  const amount = (value: number | null) => jest.spyOn(ACTION_CATALOG[kind], 'moneyAmountVnd').mockResolvedValue(value === null ? null : BigInt(value))

  it('all three switches and a reason: approved, the claim carries the demo record, the row is marked, the executor runs', async () => {
    enable(...SWITCHES)
    amount(500_000)
    const { repo, execute, decide } = setup(kind)
    expect((await decide(tenantOf('A'), 'web', REASON)).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.objectContaining({
      userId: 'A',
      note: `${DEMO_NOTE_PREFIX}${REASON}`,
      demo: { requesterId: 'A', subjectIds: [SUBJECT[kind]], amountVnd: '500000', reason: REASON },
    }))
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.not.objectContaining({ emergency: expect.anything() }))
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it.each(SWITCHES.map((missing) => [missing]))('without %s the exception does not exist: refused as today, nothing claimed or executed', async (missing) => {
    enable(...SWITCHES.filter((n) => n !== missing))
    const spy = amount(1)
    const { repo, execute, decide } = setup(kind)
    expect(await decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it.each([['0'], ['true'], ['yes'], [' '], [' 1'], ['1 ']])('the demo marker is exactly "1": %p is no demo', async (value) => {
    enable('DXOS_TWO_PERSON_MONEY', 'DXOS_DEMO_SELF_APPROVAL')
    process.env.DXOS_DEMO_REALM = value
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it.each([['no reason', undefined], ['blank', '          '], ['short', 'ngắn quá'], ['zero-width padding', 'abc\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200d\u2060']])('refuses with %s', async (_n, note) => {
    enable(...SWITCHES)
    amount(1)
    const { repo, decide } = setup(kind)
    expect(await decide(tenantOf('A'), 'web', note)).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
  })

  it('refuses on Telegram, where no reason can be given', async () => {
    enable(...SWITCHES)
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'telegram')).toEqual({ outcome: 'self_approval' })
  })

  it('an amount that cannot be read refuses', async () => {
    enable(...SWITCHES)
    amount(null)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it('an accountant never self-approves, under the demo exception either', async () => {
    enable(...SWITCHES, 'DXOS_EMERGENCY_SELF_APPROVAL')
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000000'
    const spy = amount(1)
    const { execute, decide } = setup(kind, 'C')
    await expect(decide(tenantOf('C', 'accountant'), 'web', REASON)).rejects.toThrow()
    expect(execute).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('a different manager approves normally and no demo record is made', async () => {
    enable(...SWITCHES)
    const spy = amount(1)
    const { repo, decide } = setup(kind)
    expect((await decide(tenantOf('B'))).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.not.objectContaining({ demo: expect.anything() }))
    expect(spy).not.toHaveBeenCalled()
  })

  it('it does not widen the emergency rule: with the emergency switch alone (the demo switch off) an over-limit self-approval stays refused', async () => {
    enable('DXOS_TWO_PERSON_MONEY', 'DXOS_DEMO_REALM', 'DXOS_EMERGENCY_SELF_APPROVAL')
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000'
    amount(5000)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it('with both exceptions on, a request within the emergency limit is the emergency one, never both', async () => {
    enable(...SWITCHES, 'DXOS_EMERGENCY_SELF_APPROVAL')
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000000'
    amount(500)
    const { repo, decide } = setup(kind)
    expect((await decide(tenantOf('A'), 'web', REASON)).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.objectContaining({ note: `${EMERGENCY_NOTE_PREFIX}${REASON}`, emergency: expect.anything() }))
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.not.objectContaining({ demo: expect.anything() }))
  })

  it('the exceptions are exclusive: with the emergency switch on, an amount over its limit is refused, never approved as demo', async () => {
    enable(...SWITCHES, 'DXOS_EMERGENCY_SELF_APPROVAL')
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000'
    amount(5000)
    const { repo, execute, decide } = setup(kind)
    expect(await decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it('the demo exception does not exist while the emergency switch is on, even with no limit set', async () => {
    enable(...SWITCHES, 'DXOS_EMERGENCY_SELF_APPROVAL')
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  describe('the audit of the execution says demo', () => {
    it('markExecuted and markFailed carry demo: true for a demo self-approval', async () => {
      enable(...SWITCHES)
      amount(500)
      const ok = setup(kind)
      await ok.decide(tenantOf('A'), 'web', REASON)
      expect(ok.repo.markExecuted).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.anything(), expect.objectContaining({ demo: true }))
      const bad = setup(kind)
      bad.execute.mockRejectedValueOnce(new (jest.requireActual('@/domain/errors').ConflictError)('X', 'không ghi được'))
      expect((await bad.decide(tenantOf('A'), 'web', REASON)).outcome).toBe('failed')
      expect(bad.repo.markFailed).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), expect.objectContaining({ demo: true }), 'execution_domain_error')
    })

    it('an ordinary approval by another manager does not carry it, even with the demo switches on', async () => {
      enable(...SWITCHES)
      const { repo, decide } = setup(kind)
      await decide(tenantOf('B'))
      expect(repo.markExecuted).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.anything(), expect.not.objectContaining({ demo: expect.anything() }))
    })

    it('an emergency self-approval does not carry it', async () => {
      enable('DXOS_TWO_PERSON_MONEY', 'DXOS_EMERGENCY_SELF_APPROVAL')
      process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000000'
      amount(500)
      const { repo, decide } = setup(kind)
      expect((await decide(tenantOf('A'), 'web', REASON)).outcome).toBe('executed')
      expect(repo.markExecuted).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.anything(), expect.not.objectContaining({ demo: expect.anything() }))
    })
  })
})

describe('demoSelfApproval, the guards of the rule itself', () => {
  const definition = { humanRequest: true, money: true, moneyAmountVnd: jest.fn(async () => BigInt(10)) } as never
  const call = (approver: ReturnType<typeof tenantOf>, requestedBy: string | null) =>
    demoSelfApproval({ definition, payload: {}, approver, requestedBy, note: REASON })
  beforeEach(() => { for (const n of SWITCHES) process.env[n] = '1' })

  it('a manager who is the requester gets the amount and the reason', async () => {
    expect(await call(tenantOf('A'), 'A')).toEqual({ amountVnd: BigInt(10), reason: REASON })
  })
  it('an accountant is refused even as the requester, and the amount is never read', async () => {
    ;(definition as unknown as { moneyAmountVnd: jest.Mock }).moneyAmountVnd.mockClear()
    expect(await call(tenantOf('A', 'accountant'), 'A')).toBeNull()
    expect((definition as unknown as { moneyAmountVnd: jest.Mock }).moneyAmountVnd).not.toHaveBeenCalled()
  })
  it('a manager who is not the requester, or a request with no requester, is refused', async () => {
    expect(await call(tenantOf('B'), 'A')).toBeNull()
    expect(await call(tenantOf('A'), null)).toBeNull()
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))

import { ACTION_CATALOG } from '@/application/agent/action-catalog'
import { DecideProposalUseCase, EMERGENCY_NOTE_PREFIX } from '@/application/agent/DecideProposalUseCase'
import { ReauthRequiredError } from '@/domain/errors'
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

const KEYS = ['DXOS_MONEY_STEP_UP', 'DXOS_TWO_PERSON_MONEY', 'DXOS_EMERGENCY_SELF_APPROVAL', 'DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND']
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] }
  process.env.DXOS_TWO_PERSON_MONEY = '1'
})
afterEach(() => {
  jest.restoreAllMocks()
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
})

describe.each(KINDS)('%s: the requester never approves their own request', (kind) => {
  it.each<DecisionChannel>(['web', 'telegram'])('refused on %s: self_approval, nothing claimed or executed', async (channel) => {
    const { repo, execute, decide } = setup(kind)
    expect(await decide(tenantOf('A'), channel)).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it.each<DecisionChannel>(['web', 'telegram'])('a different manager approves on %s and the executor gets the requester', async (channel) => {
    const { repo, execute, decide } = setup(kind)
    expect((await decide(tenantOf('B'), channel)).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.objectContaining({ userId: 'B', channel }))
    expect(execute).toHaveBeenCalledTimes(1)
    const ctx = (execute.mock.calls[0] as unknown[])[3] as { requestedBy: { sub: string }; proposalId: string }
    expect(ctx.requestedBy.sub).toBe('A')
    expect(ctx.proposalId).toBe('00000000-0000-0000-0000-000000000001')
  })

  it('an accountant cannot approve it at all (not their kind: 404)', async () => {
    const { execute, decide } = setup(kind)
    await expect(decide(tenantOf('C', 'accountant'))).rejects.toThrow('Không tìm thấy đề xuất')
    expect(execute).not.toHaveBeenCalled()
  })

  it('a stale request (the row changed meanwhile) is not carried out', async () => {
    const { repo, execute, decide } = setup(kind)
    ;(repo as unknown as { findById: jest.Mock }).findById.mockResolvedValue(proposalOf(kind))
    const stale = new DecideProposalUseCase(repo as never, { [TABLES[kind]]: async () => ({ ...values, n: 2 }) } as never, execute)
    const out = await stale.execute({ proposalId: 'x', tenant: tenantOf('B'), userName: 'B', decision: 'approve', channel: 'web' })
    expect(out.outcome).toBe('stale')
    expect(execute).not.toHaveBeenCalled()
    void decide
  })
})

describe.each(KINDS)('%s: the emergency self-approval', (kind) => {
  const REASON = 'Mất điện, cần chi gấp'
  const enable = (limit = '1000000') => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = limit
  }
  const amount = (value: number | null) => jest.spyOn(ACTION_CATALOG[kind], 'moneyAmountVnd').mockResolvedValue(value === null ? null : BigInt(value))

  it('all conditions hold: approved, claim carries the emergency record, the row is marked, the executor runs', async () => {
    enable()
    amount(500_000)
    const { repo, execute, decide } = setup(kind)
    expect((await decide(tenantOf('A'), 'web', REASON)).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.objectContaining({
      userId: 'A',
      note: `${EMERGENCY_NOTE_PREFIX}${REASON}`,
      emergency: { requesterId: 'A', subjectIds: [SUBJECT[kind]], amountVnd: '500000', limitVnd: '1000000', reason: REASON },
    }))
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('amount exactly at the limit passes; one above is refused', async () => {
    enable('1000000')
    amount(1_000_000)
    expect((await setup(kind).decide(tenantOf('A'), 'web', REASON)).outcome).toBe('executed')
    jest.restoreAllMocks()
    amount(1_000_001)
    const { execute, decide } = setup(kind)
    expect(await decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([['missing', undefined], ['zero', '0'], ['not a number', 'many'], ['negative', '-5']])('a limit that is %s refuses', async (_name, limit) => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
    if (limit !== undefined) process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = limit
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it('refuses when the emergency switch is off', async () => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000000'
    const spy = amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('refuses when the two-person switch is off (the emergency switch alone is nothing)', async () => {
    enable()
    delete process.env.DXOS_TWO_PERSON_MONEY
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it.each([['no reason', undefined], ['blank', '          '], ['nine characters', 'ab cd efgh'.replace(/ /g, '').slice(0, 9)], ['spaces padding a short one', '  abc   def  '], ['zero-width characters padding a short one', 'abc\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200d\u2060']])('refuses with %s', async (_n, note) => {
    enable()
    amount(1)
    const { repo, decide } = setup(kind)
    expect(await decide(tenantOf('A'), 'web', note)).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
  })

  it('refuses on Telegram, where no reason can be given', async () => {
    enable()
    amount(1)
    expect(await setup(kind).decide(tenantOf('A'), 'telegram')).toEqual({ outcome: 'self_approval' })
  })

  it('an amount that cannot be read refuses', async () => {
    enable()
    amount(null)
    expect(await setup(kind).decide(tenantOf('A'), 'web', REASON)).toEqual({ outcome: 'self_approval' })
  })

  it('an accountant never self-approves, even with the switch on and a reason', async () => {
    enable()
    const spy = amount(1)
    const { execute, decide } = setup(kind, 'C')
    await expect(decide(tenantOf('C', 'accountant'), 'web', REASON)).rejects.toThrow()
    expect(execute).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('the emergency never lets a different person bypass anything: B approves normally without a reason', async () => {
    enable()
    const spy = amount(1)
    const { repo, decide } = setup(kind)
    expect((await decide(tenantOf('B'))).outcome).toBe('executed')
    expect(repo.claim).toHaveBeenCalledWith('TC', expect.any(String), expect.not.objectContaining({ emergency: expect.anything() }))
    expect(spy).not.toHaveBeenCalled()
  })
})

describe.each(KINDS)('%s: the step-up stands at the approval', (kind) => {
  const recent = () => jest.fn(async () => undefined)
  const stale = () => jest.fn(async () => { throw new ReauthRequiredError() })
  beforeEach(() => { process.env.DXOS_MONEY_STEP_UP = '1' })

  it('web: an approval without a recent sign-in is refused before the claim and nothing is written', async () => {
    const stepUp = stale()
    const { repo, execute, decide } = setup(kind, 'A', stepUp)
    await expect(decide(tenantOf('B'))).rejects.toBeInstanceOf(ReauthRequiredError)
    expect(stepUp).toHaveBeenCalledTimes(1)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it('web: with a recent sign-in the money is written', async () => {
    const stepUp = recent()
    const { execute, decide } = setup(kind, 'A', stepUp)
    expect((await decide(tenantOf('B'))).outcome).toBe('executed')
    expect(stepUp).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('web: a rejection needs no recent sign-in', async () => {
    const stepUp = stale()
    const { repo, decide } = setup(kind, 'A', stepUp)
    repo.markRejected.mockResolvedValue({} as never)
    expect((await decide(tenantOf('B'), 'web', 'Sai phiếu', 'reject')).outcome).toBe('rejected')
    expect(stepUp).not.toHaveBeenCalled()
  })

  it('web: a use case with no step-up wired refuses (fails closed)', async () => {
    const { repo, decide } = setup(kind)
    expect((await decide(tenantOf('B'))).outcome).toBe('policy_blocked')
    expect(repo.claim).not.toHaveBeenCalled()
  })

  it('web: the emergency self-approval needs it too', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = '1000000'
    jest.spyOn(ACTION_CATALOG[kind], 'moneyAmountVnd').mockResolvedValue(BigInt(1))
    const { repo, decide } = setup(kind, 'A', jest.fn(async () => { throw new ReauthRequiredError() }))
    await expect(decide(tenantOf('A'), 'web', 'Mất điện, cần chi gấp')).rejects.toBeInstanceOf(ReauthRequiredError)
    expect(repo.claim).not.toHaveBeenCalled()
  })

  it('Telegram: refused as a policy block pointing to the web; nothing claimed; the step-up is not asked', async () => {
    const stepUp = recent()
    const { repo, execute, decide } = setup(kind, 'A', stepUp)
    const out = await decide(tenantOf('B'), 'telegram')
    expect(out).toMatchObject({ outcome: 'policy_blocked' })
    expect(JSON.stringify(out)).toContain('web')
    expect(repo.claim).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(stepUp).not.toHaveBeenCalled()
  })

  it('step-up off: Telegram approves and the step-up is never called, on either channel', async () => {
    delete process.env.DXOS_MONEY_STEP_UP
    const stepUp = stale()
    expect((await setup(kind, 'A', stepUp).decide(tenantOf('B'), 'telegram')).outcome).toBe('executed')
    expect((await setup(kind, 'A', stepUp).decide(tenantOf('B'), 'web')).outcome).toBe('executed')
    expect(stepUp).not.toHaveBeenCalled()
  })
})

describe('the step-up leaves other proposal kinds alone', () => {
  it.each<DecisionChannel>(['web', 'telegram'])('a harvest.approve approval on %s with step-up on never calls it', async (channel) => {
    process.env.DXOS_MONEY_STEP_UP = '1'
    const rows = [{ table: 'parcels', id: 'p1', sha256: sha256Hex(canonicalJson(values)) }]
    const p = { ...proposalOf('ticket.void'), kind: 'harvest.approve', origin: 'agent' as const, requestedBy: null, payload: { parcel_id: 'p1' }, evidence: { rows, sha256: evidenceDigest(rows) } }
    const repo = { findById: jest.fn(async () => p), claim: jest.fn(async () => ({ ...p, status: 'approved' as const })), markRejected: jest.fn(), markStale: jest.fn(), markExpired: jest.fn(), markExecuted: jest.fn(async () => undefined), markFailed: jest.fn() }
    const stepUp = jest.fn(async () => { throw new ReauthRequiredError() })
    const execute = jest.fn(async () => ({ done: true }))
    const out = await new DecideProposalUseCase(repo as never, { parcels: async () => values } as never, execute, undefined, undefined, undefined, undefined, stepUp)
      .execute({ proposalId: p.id, tenant: tenantOf('B'), userName: 'B', decision: 'approve', channel })
    expect(out.outcome).toBe('executed')
    expect(stepUp).not.toHaveBeenCalled()
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { FakeSettlementPort } from '../../../../__tests__/__mocks__/settlement-fakes'
import { FakeTicketPort } from '../../../../__tests__/__mocks__/weighing-fakes'

const tickets = new FakeTicketPort()
const settlements = new FakeSettlementPort()
const guard = { leafTicket: jest.fn(), household: jest.fn() }

jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn(() => tickets) }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn(() => settlements) }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => guard) }))

import { ACTION_CATALOG, humanRequestKinds } from '@/application/agent/action-catalog'
import { isEvidenceStale } from '@/application/agent/actions/journal-evidence'
import { householdLedgerValues, memberSettlementValues } from '@/application/agent/actions/money-evidence'
import { evidenceDigest } from '@/domain/agent/evidence'
import { ForbiddenError } from '@/domain/errors'

const MONEY_KINDS = ['ticket.void', 'settlement.payout', 'ledger.adjust']
const manager = { userId: 'mgr-2', role: 'manager' as const, htxCode: 'TC', htxProfileId: 'htx-tc', userName: 'B' }
const ctx = { requestedBy: { sub: 'acc-1', name: 'A', role: 'accountant' as const, at: '2026-12-04T00:00:00Z' }, proposalId: 'p-1' }

beforeEach(() => {
  delete process.env.DXOS_TWO_PERSON_MONEY
  jest.restoreAllMocks()
  guard.leafTicket.mockResolvedValue(undefined)
  guard.household.mockResolvedValue(undefined)
})
afterAll(() => { delete process.env.DXOS_TWO_PERSON_MONEY })

describe('the three money request kinds in the catalogue', () => {
  it.each(MONEY_KINDS)('%s is a human, money, never-autonomous request a manager approves', (kind) => {
    expect(ACTION_CATALOG[kind]).toMatchObject({
      origins: ['user'], money: true, autonomy: 'never', approverRoles: ['manager'], repeatAfterHours: null, humanRequest: true,
    })
    expect(ACTION_CATALOG[kind].starters).toEqual(['accountant', 'manager'])
  })

  it('humanRequestKinds lists exactly these three', () => {
    expect(humanRequestKinds().sort()).toEqual([...MONEY_KINDS].sort())
  })

  it('guard: every built-in kind a person can start that moves money carries humanRequest (else the AI numbers thin out)', () => {
    for (const d of Object.values(ACTION_CATALOG)) {
      const humanStarter = d.origins.includes('user') && (d.starters ?? []).some((r) => r === 'accountant' || r === 'manager' || r === 'officer' || r === 'farmer')
      if (humanStarter && d.money === true) expect(`${d.kind}: ${d.humanRequest}`).toBe(`${d.kind}: true`)
    }
  })

  it('a kind without humanRequest is not in the list (plugin actions are never flagged)', () => {
    expect(humanRequestKinds()).not.toContain('journal.approve')
  })
})

describe('evidence of the new rows', () => {
  it('a settlement line carries amount, paid_at and period status, and no bank account', () => {
    const values = memberSettlementValues({ id: 'l1', period_id: 'p1', household_id: 'h1', payable_vnd: BigInt(1_500_000), paid_at: null, period: { status: 'CLOSED' } })
    expect(values).toEqual({ id: 'l1', period_id: 'p1', household_id: 'h1', payable_vnd: '1500000', paid_at: null, period_status: 'CLOSED' })
    expect(JSON.stringify(values)).not.toMatch(/bank/i)
  })

  it('a household carries its ledger sum only', () => {
    expect(householdLedgerValues({ id: 'h1', balance_vnd: BigInt(-250) })).toEqual({ id: 'h1', ledger_balance_vnd: '-250' })
  })

  it('a row that changed after the request makes it stale; an unchanged one does not', async () => {
    const values = memberSettlementValues({ id: 'l1', period_id: 'p1', household_id: 'h1', payable_vnd: BigInt(10), paid_at: null, period: { status: 'CLOSED' } })
    const { sha256Hex, canonicalJson } = await import('@/domain/agent/evidence')
    const rows = [{ table: 'member_settlements', id: 'l1', sha256: sha256Hex(canonicalJson(values)) }]
    const evidence = { rows, sha256: evidenceDigest(rows) }
    const loaders = { member_settlements: jest.fn(async () => values) }
    expect(await ACTION_CATALOG['settlement.payout'].isStale({}, evidence, { htxCode: 'TC', loaders })).toBe(false)
    loaders.member_settlements.mockResolvedValue({ ...values, paid_at: '2026-12-04T01:00:00.000Z' })
    expect(await isEvidenceStale(evidence, 'TC', loaders)).toBe(true)
    loaders.member_settlements.mockResolvedValue(null as never)
    expect(await ACTION_CATALOG['settlement.payout'].isStale({}, evidence, { htxCode: 'TC', loaders })).toBe(true)
  })
})

describe('what execute does for each kind (the callers of the three use cases)', () => {
  it('ticket.void: with the rule on and a requester, the ticket is voided and recorded under the requester', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    tickets.voidOutcome = { kind: 'voided', ticket: { id: 't1', status: 'VOIDED' } as never }
    const spy = jest.spyOn(tickets, 'voidTicket')
    const result = await ACTION_CATALOG['ticket.void'].execute({ ticket_id: 't1', reason: 'Cân nhầm hộ' }, manager, ctx)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', userId: 'acc-1' }))
    expect(result).toEqual({ ticket_id: 't1', status: 'VOIDED' })
    expect(guard.leafTicket).toHaveBeenCalledWith('t1')
  })

  it('ticket.void: without a requester context the use case refuses (SECOND_PERSON_REQUIRED)', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const spy = jest.spyOn(tickets, 'voidTicket')
    const err = await ACTION_CATALOG['ticket.void'].execute({ ticket_id: 't1', reason: 'Cân nhầm hộ' }, manager).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ForbiddenError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('settlement.payout: recorded under the requester; refused without a requester context', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const spy = jest.spyOn(settlements, 'payLine').mockResolvedValue({ kind: 'paid', line: { paid_at: '2026-12-04T00:00:00.000Z' } as never })
    const payload = { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' as const }
    expect(await ACTION_CATALOG['settlement.payout'].execute(payload, manager, ctx)).toEqual({ line_id: 'l1', paid_at: '2026-12-04T00:00:00.000Z' })
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ lineId: 'l1', periodId: 'p1', userId: 'acc-1' }))
    spy.mockClear()
    await expect(ACTION_CATALOG['settlement.payout'].execute(payload, manager)).rejects.toBeInstanceOf(ForbiddenError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('ledger.adjust: recorded under the requester; refused without a requester context', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const spy = jest.spyOn(settlements, 'addAdjustment').mockResolvedValue({ id: 'e1' } as never)
    const payload = { household_id: 'hh-1', amount_vnd: '-1000', reason: 'Sửa số dư sai' }
    expect(await ACTION_CATALOG['ledger.adjust'].execute(payload, manager, ctx)).toEqual({ household_id: 'hh-1', entry_id: 'e1' })
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'hh-1', userId: 'acc-1' }))
    spy.mockClear()
    await expect(ACTION_CATALOG['ledger.adjust'].execute(payload, manager)).rejects.toBeInstanceOf(ForbiddenError)
    expect(spy).not.toHaveBeenCalled()
  })

  it('every business check still runs: a settled ticket makes the executed request fail with the old error', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    tickets.voidOutcome = { kind: 'settled' }
    await expect(ACTION_CATALOG['ticket.void'].execute({ ticket_id: 't1', reason: 'Cân nhầm hộ' }, manager, ctx)).rejects.toMatchObject({ code: 'TICKET_SETTLED' })
  })

  it('amounts for the emergency rule: adjustment is absolute, void and payout are read from the rows', async () => {
    expect(await ACTION_CATALOG['ledger.adjust'].moneyAmountVnd!({ household_id: 'h', amount_vnd: '-1200', reason: 'abcdef' }, manager)).toBe(BigInt(1200))
    expect(await ACTION_CATALOG['ledger.adjust'].moneyAmountVnd!({ household_id: 'h', amount_vnd: '1200', reason: 'abcdef' }, manager)).toBe(BigInt(1200))
    jest.spyOn(tickets, 'get').mockResolvedValue({ amount_vnd: '350000' } as never)
    expect(await ACTION_CATALOG['ticket.void'].moneyAmountVnd!({ ticket_id: 't1', reason: 'abc' }, manager)).toBe(BigInt(350000))
    jest.spyOn(tickets, 'get').mockResolvedValue(null)
    expect(await ACTION_CATALOG['ticket.void'].moneyAmountVnd!({ ticket_id: 't1', reason: 'abc' }, manager)).toBeNull()
    jest.spyOn(settlements, 'closedLines').mockResolvedValue([{ id: 'l1', payable_vnd: '900000' }] as never)
    expect(await ACTION_CATALOG['settlement.payout'].moneyAmountVnd!({ period_id: 'p', line_id: 'l1', method: 'CASH' }, manager)).toBe(BigInt(900000))
    expect(await ACTION_CATALOG['settlement.payout'].moneyAmountVnd!({ period_id: 'p', line_id: 'zz', method: 'CASH' }, manager)).toBeNull()
  })
})

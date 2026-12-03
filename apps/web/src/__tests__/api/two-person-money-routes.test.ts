/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { answerWithMoneyRequest } from '@/lib/api/money-request'
import { requireRecentAuth } from '@/lib/api/recent-auth'
import { ReauthRequiredError } from '@/domain/errors'
import * as ticketVoid from '@/app/api/leaf-tickets/[id]/void/route'
import * as payoutRoute from '@/app/api/settlements/[id]/lines/[lineId]/payout/route'
import * as adjustments from '@/app/api/ledger/adjustments/route'
import { FakeSettlementPort } from '../../../__tests__/__mocks__/settlement-fakes'
import { FakeTicketPort } from '../../../__tests__/__mocks__/weighing-fakes'

const tickets = new FakeTicketPort()
const settlements = new FakeSettlementPort()
const guard = { household: jest.fn(), leafTicket: jest.fn() }

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => guard) }))
jest.mock('@/lib/api/recent-auth', () => ({ requireRecentAuth: jest.fn() }))
jest.mock('@/lib/api/money-request', () => ({ answerWithMoneyRequest: jest.fn() }))
jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn(() => tickets) }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn(() => settlements) }))

const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', userName: role })
const post = (data: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(data) })
const ctx = (id: string, lineId?: string) => ({ params: Promise.resolve({ id, lineId }) })
const pending = () => (answerWithMoneyRequest as jest.Mock).mockImplementation(async () => NextResponse.json({ pending: true, proposal_id: 'prop-1' }, { status: 202 }))

const CALLS = {
  'ticket.void': { body: { reason: 'Cân nhầm hộ' }, payload: { ticket_id: 't1', reason: 'Cân nhầm hộ' }, call: (b: unknown) => ticketVoid.POST(post(b), ctx('t1')) },
  'settlement.payout': { body: { method: 'CASH', ref: 'TM-1' }, payload: { period_id: 'p1', line_id: 'l1', method: 'CASH', ref: 'TM-1' }, call: (b: unknown) => payoutRoute.POST(post(b), ctx('p1', 'l1')) },
  'ledger.adjust': { body: { household_id: 'hh1', amount_vnd: '-9000', reason: 'Sửa số dư sai' }, payload: { household_id: 'hh1', amount_vnd: '-9000', reason: 'Sửa số dư sai' }, call: (b: unknown) => adjustments.POST(post(b), {}) },
} as const

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_TWO_PERSON_MONEY
  ;(requireRecentAuth as jest.Mock).mockResolvedValue(undefined)
  guard.household.mockResolvedValue(undefined)
  guard.leafTicket.mockResolvedValue(undefined)
  tickets.voidOutcome = { kind: 'voided', ticket: { id: 't1', status: 'VOIDED' } as never }
  jest.spyOn(settlements, 'payLine').mockResolvedValue({ kind: 'paid', line: { id: 'l1' } as never })
  jest.spyOn(settlements, 'addAdjustment').mockResolvedValue({ id: 'e1' } as never)
})
afterAll(() => { delete process.env.DXOS_TWO_PERSON_MONEY })

describe('the switch off: the three routes behave exactly as before', () => {
  it('void answers 200 with the ticket, writes as the caller, stores no request', async () => {
    signIn('accountant')
    const spy = jest.spyOn(tickets, 'voidTicket')
    const res = await CALLS['ticket.void'].call(CALLS['ticket.void'].body)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: 't1', status: 'VOIDED' } })
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'accountant-1' }))
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })

  it('payout answers 200 with the line and writes as the caller', async () => {
    signIn('accountant')
    const res = await CALLS['settlement.payout'].call(CALLS['settlement.payout'].body)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: 'l1' } })
    expect(settlements.payLine).toHaveBeenCalledWith(expect.objectContaining({ userId: 'accountant-1' }))
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })

  it('adjustment answers 201 for a manager and 403 for an accountant, as before', async () => {
    signIn('manager')
    const res = await CALLS['ledger.adjust'].call(CALLS['ledger.adjust'].body)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ data: { id: 'e1' } })
    signIn('accountant')
    expect((await CALLS['ledger.adjust'].call(CALLS['ledger.adjust'].body)).status).toBe(403)
    expect(settlements.addAdjustment).toHaveBeenCalledTimes(1)
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })
})

describe('the switch on: a request instead of money', () => {
  let voidSpy: jest.SpyInstance
  beforeEach(() => { process.env.DXOS_TWO_PERSON_MONEY = '1'; pending(); voidSpy = jest.spyOn(tickets, 'voidTicket') })

  it.each([
    ['ticket.void', 'accountant'], ['ticket.void', 'manager'],
    ['settlement.payout', 'accountant'], ['settlement.payout', 'manager'],
    ['ledger.adjust', 'accountant'], ['ledger.adjust', 'manager'],
  ] as const)('%s by a %s answers 202 {pending, proposal_id} and writes nothing', async (kind, role) => {
    signIn(role)
    const res = await CALLS[kind].call(CALLS[kind].body)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ pending: true, proposal_id: 'prop-1' })
    expect(answerWithMoneyRequest).toHaveBeenCalledWith(expect.objectContaining({ role }), kind, CALLS[kind].payload)
    expect(voidSpy).not.toHaveBeenCalled()
    expect(settlements.payLine).not.toHaveBeenCalled()
    expect(settlements.addAdjustment).not.toHaveBeenCalled()
  })

  it.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s: a farmer and an officer still get 403, and nothing is stored', async (kind) => {
    for (const role of ['farmer', 'officer']) {
      signIn(role)
      expect((await CALLS[kind].call(CALLS[kind].body)).status).toBe(403)
    }
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })

  it.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s: a bad body is still 400 and nothing is stored', async (kind) => {
    signIn('manager')
    expect((await CALLS[kind].call({ unknown: 1 })).status).toBe(400)
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })

  it('the payout route asks for a recent sign-in before storing; a stale one answers 401 and stores nothing', async () => {
    signIn('accountant')
    const order: string[] = []
    ;(requireRecentAuth as jest.Mock).mockImplementation(async () => { order.push('auth') })
    ;(answerWithMoneyRequest as jest.Mock).mockImplementation(async () => { order.push('request'); return NextResponse.json({ pending: true, proposal_id: 'p' }, { status: 202 }) })
    expect((await CALLS['settlement.payout'].call(CALLS['settlement.payout'].body)).status).toBe(202)
    expect(order).toEqual(['auth', 'request'])
    jest.clearAllMocks()
    ;(requireRecentAuth as jest.Mock).mockRejectedValue(new ReauthRequiredError())
    const res = await CALLS['settlement.payout'].call(CALLS['settlement.payout'].body)
    expect(res.status).toBe(401)
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })

  it('a ticket the guard refuses (another cooperative) never reaches the request', async () => {
    signIn('accountant')
    guard.leafTicket.mockRejectedValue(new Error('guard'))
    expect((await CALLS['ticket.void'].call(CALLS['ticket.void'].body)).status).toBe(500)
    expect(answerWithMoneyRequest).not.toHaveBeenCalled()
  })
})

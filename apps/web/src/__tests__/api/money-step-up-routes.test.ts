/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The four money routes that write without asking for a recent sign-in, next to the payout route that does:
// with DXOS_MONEY_STEP_UP on and a stale sign-in they answer as the payout route does and write nothing.

import { requireTenant } from '@/lib/api/tenant'
import { auth } from '@/auth'
import { NotFoundError, ForbiddenError } from '@/domain/errors'
import * as adjustments from '@/app/api/ledger/adjustments/route'
import * as ticketVoid from '@/app/api/leaf-tickets/[id]/void/route'
import * as advanceVoid from '@/app/api/input-advances/[id]/void/route'
import * as salesPayments from '@/app/api/sales/orders/[id]/payments/route'
import * as payout from '@/app/api/settlements/[id]/lines/[lineId]/payout/route'

const writes = {
  adjust: jest.fn(), voidTicket: jest.fn(), voidAdvance: jest.fn(), pay: jest.fn(), payout: jest.fn(),
}
const guard = { household: jest.fn(), leafTicket: jest.fn(), inputAdvance: jest.fn(), salesOrder: jest.fn() }

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => guard) }))
jest.mock('@/lib/api/money-request', () => ({ answerWithMoneyRequest: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))
jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaInputRepository', () => ({ PrismaInputRepository: jest.fn() }))
jest.mock('@/infrastructure/db/sales/PrismaSalesRepository', () => ({ PrismaSalesRepository: jest.fn() }))
jest.mock('@/application/ledger/SettlementUseCases', () => ({
  CreateLedgerAdjustmentUseCase: jest.fn(() => ({ execute: (...a: unknown[]) => writes.adjust(...a) })),
  RecordPayoutUseCase: jest.fn(() => ({ execute: (...a: unknown[]) => writes.payout(...a) })),
}))
jest.mock('@/application/weighing/VoidFreshLeafTicketUseCase', () => ({ VoidFreshLeafTicketUseCase: jest.fn(() => ({ execute: (...a: unknown[]) => writes.voidTicket(...a) })) }))
jest.mock('@/application/ledger/VoidInputAdvanceUseCase', () => ({ VoidInputAdvanceUseCase: jest.fn(() => ({ execute: (...a: unknown[]) => writes.voidAdvance(...a) })) }))
jest.mock('@/application/sales/SalesUseCases', () => ({ AddPaymentUseCase: jest.fn(() => ({ execute: (...a: unknown[]) => writes.pay(...a) })) }))

const post = (data: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(data) })
const ctx = { params: Promise.resolve({ id: 'x1', lineId: 'l1' }) }

const ROUTES = {
  'ledger/adjustments': { call: () => adjustments.POST(post({ household_id: 'hh1', amount_vnd: '-9000', reason: 'Sửa số dư sai' }), {}), write: writes.adjust, status: 201 },
  'leaf-tickets/[id]/void': { call: () => ticketVoid.POST(post({ reason: 'Cân nhầm hộ' }), ctx), write: writes.voidTicket, status: 200 },
  'input-advances/[id]/void': { call: () => advanceVoid.POST(post({ reason: 'Ghi nhầm hộ' }), ctx), write: writes.voidAdvance, status: 200 },
  'sales/orders/[id]/payments': { call: () => salesPayments.POST(post({ amount_vnd: '500000', method: 'CASH' }), ctx), write: writes.pay, status: 201 },
} as const
// The reference: the payout route's own answer to a stale sign-in.
const payoutCall = () => payout.POST(post({ method: 'CASH', ref: 'TM-1' }), ctx)

const asRole = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', userName: role })
const signInAgeSeconds = (age: number | undefined) =>
  (auth as jest.Mock).mockResolvedValue({ authTime: age === undefined ? undefined : Math.floor(Date.now() / 1000) - age })

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_MONEY_STEP_UP
  delete process.env.DXOS_TWO_PERSON_MONEY
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'm-1', role: 'manager', htxCode: 'TC', htxProfileId: 'htx-tc', userName: 'm' })
  Object.values(guard).forEach((g) => g.mockResolvedValue(undefined))
  Object.values(writes).forEach((w) => w.mockResolvedValue({ id: 'ok' }))
})
afterAll(() => { delete process.env.DXOS_MONEY_STEP_UP })

describe.each(Object.entries(ROUTES))('%s', (_name, route) => {
  it('with the switch on and a sign-in older than the limit, answers as the payout route does and writes nothing', async () => {
    process.env.DXOS_MONEY_STEP_UP = '1'
    signInAgeSeconds(3600)
    const reference = await payoutCall()
    const res = await route.call()
    expect(reference.status).toBe(401)
    expect(res.status).toBe(reference.status)
    expect(await res.json()).toEqual(await reference.json())
    expect(route.write).not.toHaveBeenCalled()
  })

  it('with the switch on and no sign-in time at all, answers 401 REAUTH_REQUIRED', async () => {
    process.env.DXOS_MONEY_STEP_UP = '1'
    signInAgeSeconds(undefined)
    const res = await route.call()
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('REAUTH_REQUIRED')
    expect(route.write).not.toHaveBeenCalled()
  })

  it('with the switch on and a fresh sign-in, writes as before', async () => {
    process.env.DXOS_MONEY_STEP_UP = '1'
    signInAgeSeconds(30)
    const res = await route.call()
    expect(res.status).toBe(route.status)
    expect(route.write).toHaveBeenCalledTimes(1)
  })

  it('with the switch off, writes as before even with a stale sign-in, and does not even read the session', async () => {
    signInAgeSeconds(86_400)
    const res = await route.call()
    expect(res.status).toBe(route.status)
    expect(route.write).toHaveBeenCalledTimes(1)
    expect(auth).not.toHaveBeenCalled()
  })
})

describe('a wrong role with the switch on is refused before any sign-in prompt', () => {
  it('sales payments: a farmer with a stale sign-in gets 403', async () => {
    process.env.DXOS_MONEY_STEP_UP = '1'
    signInAgeSeconds(3600)
    asRole('farmer')
    const res = await ROUTES['sales/orders/[id]/payments'].call()
    expect(res.status).toBe(403)
    expect(writes.pay).not.toHaveBeenCalled()
  })
})

describe('the switch off: a non-staff caller gets the answers the base gave', () => {
  it('sales payments: a bad body is 400', async () => {
    asRole('farmer')
    const res = await salesPayments.POST(post({ amount_vnd: 'abc', method: 'CASH' }), ctx)
    expect(res.status).toBe(400)
  })

  it('sales payments: a foreign or missing order is 404, before the use case is reached', async () => {
    asRole('officer')
    guard.salesOrder.mockRejectedValue(new NotFoundError('Resource not found'))
    const res = await ROUTES['sales/orders/[id]/payments'].call()
    expect(res.status).toBe(404)
    expect(writes.pay).not.toHaveBeenCalled()
  })

  it('sales payments: a valid body on an own order reaches the use case, which refuses the role itself', async () => {
    asRole('farmer')
    writes.pay.mockRejectedValue(new ForbiddenError('Forbidden'))
    const res = await ROUTES['sales/orders/[id]/payments'].call()
    expect(res.status).toBe(403)
    expect(writes.pay).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['ledger/adjustments', 403, 'ledger'],
    ['leaf-tickets/[id]/void', 403, 'ticket'],
    ['input-advances/[id]/void', 403, 'advance'],
  ] as const)('%s: a farmer gets 403 from its own role check, not a sign-in prompt, and nothing is written', async (name, status) => {
    asRole('farmer')
    const res = await ROUTES[name].call()
    expect(res.status).toBe(status)
    expect(auth).not.toHaveBeenCalled()
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP13-03: two route cases of the tea flow that no other suite holds. A weighing sent twice after a lost answer, and the
// roles that must be refused on a money adjustment. The real use cases run; only the repositories are fakes.

import { requireTenant } from '@/lib/api/tenant'
import * as tickets from '@/app/api/leaf-tickets/route'
import * as adjustments from '@/app/api/ledger/adjustments/route'
import { FakeTicketPort } from '../../../__tests__/__mocks__/weighing-fakes'
import { FakeSettlementPort } from '../../../__tests__/__mocks__/settlement-fakes'

const fakeTickets = new FakeTicketPort()
const fakeSettlement = new FakeSettlementPort()
const guard = { household: jest.fn(), parcel: jest.fn(), leafGrade: jest.fn(), leafTicket: jest.fn(), cropCycle: jest.fn() }

jest.mock('@/application/zalo/zalo-services', () => ({ zaloNotifier: () => ({ enqueue: jest.fn(async () => ({ queued: 0, skipped: 0 })) }) }))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => guard) }))
jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn(() => fakeTickets) }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn(() => fakeSettlement) }))

let currentUser = 'u1'
const signIn = (role: string, userId = 'u1') => {
  currentUser = userId
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode: 'TC', htxProfileId: 'htx-tc', userName: role })
}
const clientId = '3f2b8c1e-5a47-4d0e-9b62-1c7a9e4d5f10'
const weighing = { household_id: 'hh-1', parcel_id: 'p-1', grade_id: 'g-1', gross_kg: 100, deduction_pct: 5, client_id: clientId }
const post = (data: unknown) => tickets.POST(new Request('http://x/api/leaf-tickets', { method: 'POST', body: JSON.stringify(data) }), {})

beforeEach(() => {
  jest.clearAllMocks()
  Object.assign(fakeTickets, new FakeTicketPort())
  Object.assign(fakeSettlement, new FakeSettlementPort())
  guard.household.mockResolvedValue(undefined)
  // The same rule as the database key: one ticket for each user and client_id.
  const written = new Map<string, unknown>()
  jest.spyOn(fakeTickets, 'findByClientId').mockImplementation(async (userId: string, id: string) => (written.get(`${userId}:${id}`) as never) ?? null)
  jest.spyOn(fakeTickets, 'inTicketTransaction').mockImplementation(async (work) => {
    const ticket = await FakeTicketPort.prototype.inTicketTransaction.call(fakeTickets, work)
    written.set(`${currentUser}:${clientId}`, ticket)
    return ticket
  })
})

describe('a weighing sent twice by the same user after a lost answer', () => {
  it('answers 201, then 200 with the same ticket, and holds one ticket', async () => {
    signIn('accountant')
    const first = await post(weighing)
    expect(first.status).toBe(201)
    const replay = await post(weighing)
    expect(replay.status).toBe(200)
    expect((await replay.json()).data.id).toBe((await first.json()).data.id)
    expect(fakeTickets.tickets).toHaveLength(1)
  })

  it('writes a second ticket for another user who sends the same client_id', async () => {
    signIn('accountant')
    await post(weighing)
    signIn('accountant', 'u2')
    const other = await post(weighing)
    expect(other.status).toBe(201)
    expect(fakeTickets.tickets).toHaveLength(2)
  })
})

describe('POST /api/ledger/adjustments', () => {
  it.each(['officer', 'farmer', 'accountant'])('a %s gets 403 and nothing is booked', async (role) => {
    // With the two-person switch on, the role rules change; this case is about the default (off) behaviour.
    const saved = process.env.DXOS_TWO_PERSON_MONEY
    delete process.env.DXOS_TWO_PERSON_MONEY
    signIn(role)
    const res = await adjustments.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ household_id: 'hh-1', amount_vnd: '-100000', reason: 'Sửa nhầm số' }) }), {})
    expect(res.status).toBe(403)
    expect(fakeSettlement.ledger).toHaveLength(0)
    if (saved !== undefined) process.env.DXOS_TWO_PERSON_MONEY = saved
  })
})

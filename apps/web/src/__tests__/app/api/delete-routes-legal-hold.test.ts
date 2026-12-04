/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { DELETE as deleteJournal } from '@/app/api/journal/[id]/route'
import { DELETE as deleteParcel } from '@/app/api/farm/parcels/[id]/route'

const journalDelete = jest.fn()
const parcelDelete = jest.fn()
const holdFindFirst = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn(async () => ({ userId: 'u1', htxCode: 'TC', htxProfileId: 'p-1' })) }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => ({ journalEntry: jest.fn(), parcel: jest.fn() })) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))
// The repositories check the hold in their own transaction; here a fake transaction stands in, with the real check.
const checkHold = async (hold?: { htxId: string }) => {
  const { lockAndAssertNotHeld } = jest.requireActual('@/infrastructure/db/governance/held-cooperatives')
  await lockAndAssertNotHeld({ $queryRaw: async () => [], legalHold: { findFirst: (...a: unknown[]) => holdFindFirst(...a) } }, hold, 'hh-1')
}
jest.mock('@/infrastructure/db/journal/PrismaJournalRepository', () => ({
  PrismaJournalRepository: jest.fn(() => ({
    findById: async () => ({ id: 'e1', household_id: 'hh-1', status: 'DRAFT' }),
    delete: async (id: string, hold?: { htxId: string }) => {
      await checkHold(hold)
      return journalDelete(id)
    },
  })),
}))
jest.mock('@/infrastructure/db/farm/PrismaParcelRepository', () => ({
  PrismaParcelRepository: jest.fn(() => ({
    findById: async () => ({ id: 'pc1', household_id: 'hh-1' }),
    countActiveLotLinks: async () => 0,
    delete: async (id: string, hold?: { htxId: string }) => {
      await checkHold(hold)
      return parcelDelete(id)
    },
  })),
}))
jest.mock('@/infrastructure/db/farm/PrismaHouseholdRepository', () => ({
  PrismaHouseholdRepository: jest.fn(() => ({ findByKeycloakUserId: async () => ({ id: 'hh-1' }) })),
}))

const ctx = { params: Promise.resolve({ id: 'x1' }) }
const req = new Request('http://localhost/x', { method: 'DELETE' })

beforeEach(() => {
  jest.clearAllMocks()
  ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: 'TC' } })
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe.each([
  ['DELETE /api/journal/[id]', deleteJournal, journalDelete],
  ['DELETE /api/farm/parcels/[id]', deleteParcel, parcelDelete],
])('%s', (_name, handler, del) => {
  it('switch off: deletes as before and never reads the hold table', async () => {
    const res = await handler(req, ctx)
    expect(res.status).toBe(200)
    expect(del).toHaveBeenCalledTimes(1)
    expect(holdFindFirst).not.toHaveBeenCalled()
  })

  it('switch on, a hold: 409 LEGAL_HOLD_ACTIVE and nothing deleted', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindFirst.mockResolvedValue({ id: 'h1' })
    const res = await handler(req, ctx)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toEqual({ code: 'LEGAL_HOLD_ACTIVE', message: 'Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.' })
    expect(del).not.toHaveBeenCalled()
  })

  it('switch on, no hold: deletes', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindFirst.mockResolvedValue(null)
    expect((await handler(req, ctx)).status).toBe(200)
    expect(del).toHaveBeenCalledTimes(1)
  })

  it('switch on, the hold lookup fails: 503 and nothing deleted', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindFirst.mockRejectedValue(new Error('db down'))
    const res = await handler(req, ctx)
    expect(res.status).toBe(503)
    expect(del).not.toHaveBeenCalled()
  })
})

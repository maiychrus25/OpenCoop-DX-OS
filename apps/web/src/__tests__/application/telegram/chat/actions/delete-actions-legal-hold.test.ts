/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The two delete buttons with the data lifecycle switch on. The real use cases run; the repositories are fakes whose delete runs the real
// hold check on a fake transaction, so taking the hold out of an action (or out of its use case call) fails a test here.

import { CHAT_ACTIONS } from '@/application/telegram/chat/actions'
import type { ChatUser } from '@/application/telegram/chat/types'

const holdFindFirst = jest.fn()
const journalDelete = jest.fn()
const parcelDelete = jest.fn()
const checkHold = async (hold?: { htxId: string }) => {
  const { lockAndAssertNotHeld } = jest.requireActual('@/infrastructure/db/governance/held-cooperatives')
  await lockAndAssertNotHeld({ $queryRaw: async () => [], legalHold: { findFirst: (...a: unknown[]) => holdFindFirst(...a) } }, hold, 'hh1')
}

jest.mock('@/auth', () => {
  throw new Error('chat code loaded the browser session')
})
jest.mock('@/lib/auth/core-token', () => {
  throw new Error('chat code loaded the browser session token')
})
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))
jest.mock('@/lib/api/tenant-guard', () => ({ TenantGuard: jest.fn(() => ({ parcel: async () => undefined })) }))
jest.mock('@/infrastructure/db/journal/PrismaJournalRepository', () => ({
  PrismaJournalRepository: jest.fn(() => ({
    findManyScoped: async (ids: string[]) => ids.map((id) => ({ id, household_id: 'hh1', status: 'DRAFT', entry_date: new Date('2026-11-25T00:00:00Z'), activity_type: 'SPRAYING', parcel_code: 'P1' })),
    findById: async (id: string) => ({ id, household_id: 'hh1', status: 'DRAFT' }),
    delete: async (id: string, hold?: { htxId: string }) => {
      await checkHold(hold)
      journalDelete(id)
    },
  })),
}))
jest.mock('@/infrastructure/db/farm/PrismaParcelRepository', () => ({
  PrismaParcelRepository: jest.fn(() => ({
    findById: async (id: string) => ({ id, parcel_code: 'P1', household_id: 'hh1' }),
    countActiveLotLinks: async () => 0,
    delete: async (id: string, hold?: { htxId: string }) => {
      await checkHold(hold)
      parcelDelete(id)
    },
  })),
}))

const farmer: ChatUser = { tenant: { userId: 'f1', role: 'farmer', htxCode: 'TC', htxProfileId: 'htx-tc' }, userName: 'A', householdId: 'hh1', telegramUserId: '1', chatId: 1 }
const officer: ChatUser = { tenant: { userId: 'o1', role: 'officer', htxCode: 'TC', htxProfileId: 'htx-tc' }, userName: 'O', householdId: null, telegramUserId: '2', chatId: 2 }
const deps = { photos: { put: jest.fn(), get: jest.fn(), delete: jest.fn() } }
const NOW = new Date('2026-11-27T03:00:00.000Z')
const action = (name: string) => CHAT_ACTIONS.find((a) => a.name === name)!

beforeEach(() => {
  jest.clearAllMocks()
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe.each([
  ['journal.delete', farmer, { entry_id: 'e1' }, journalDelete, 'Đã rút lại nhật ký.'],
  ['parcel.delete', officer, { parcel_id: 'p1' }, parcelDelete, 'Đã xoá thửa P1.'],
])('%s with the data lifecycle switch', (name, user, payload, del, done) => {
  it('off: deletes and reads no hold', async () => {
    expect(await action(name).execute(payload as never, user, deps as never, NOW)).toBe(done)
    expect(del).toHaveBeenCalledTimes(1)
    expect(holdFindFirst).not.toHaveBeenCalled()
  })

  describe('on', () => {
    beforeEach(() => {
      process.env.DXOS_DATA_LIFECYCLE = 'true'
    })

    it('not held: deletes', async () => {
      holdFindFirst.mockResolvedValue(null)
      expect(await action(name).execute(payload as never, user, deps as never, NOW)).toBe(done)
      expect(del).toHaveBeenCalledTimes(1)
      expect(holdFindFirst.mock.calls[0][0].where.htx_profile_id).toBe('htx-tc')
    })

    it('held: refused with the plain sentence (no id) and nothing deleted', async () => {
      holdFindFirst.mockResolvedValue({ id: 'h1' })
      const err = await action(name).execute(payload as never, user, deps as never, NOW).catch((e: Error) => e)
      expect(err).toMatchObject({ code: 'LEGAL_HOLD_ACTIVE', message: 'Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.' })
      expect(del).not.toHaveBeenCalled()
    })

    it('the hold cannot be read: refused and nothing deleted', async () => {
      holdFindFirst.mockRejectedValue(new Error('db down'))
      await expect(action(name).execute(payload as never, user, deps as never, NOW)).rejects.toMatchObject({ code: 'POLICY_CHECK_UNAVAILABLE' })
      expect(del).not.toHaveBeenCalled()
    })
  })
})

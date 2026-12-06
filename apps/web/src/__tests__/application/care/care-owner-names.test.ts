/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { careOwnerNames, OWNER_NAME_TIMEOUT_MS } from '@/application/care/care-services'

const usersStrictWithRoles = jest.fn()
const adapter = { build: jest.fn() }
jest.mock('@/application/agent/staff/StaffAssigneeDirectory', () => ({
  StaffAssigneeDirectory: class {
    usersStrictWithRoles(...a: unknown[]) {
      return usersStrictWithRoles(...a)
    }
  },
}))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: class { constructor() { adapter.build() } } }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: class {} }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))

const user = (id: string, name: string) => ({ kind: 'user', ref: `user:${id}`, name, role: 'officer' })
const manager = { id: 'm1', role: 'manager' }

beforeEach(() => {
  jest.clearAllMocks()
  adapter.build.mockReset()
  jest.useRealTimers()
})
afterEach(() => jest.useRealTimers())

describe('careOwnerNames', () => {
  it('a manager gets every name, an officer only their own', async () => {
    usersStrictWithRoles.mockResolvedValue([user('m1', 'Lan'), user('o1', 'Mai')])
    expect(Array.from(await careOwnerNames('TC', manager))).toEqual([['m1', 'Lan'], ['o1', 'Mai']])
    expect(Array.from(await careOwnerNames('TC', { id: 'o1', role: 'officer' }))).toEqual([['o1', 'Mai']])
    expect(usersStrictWithRoles).toHaveBeenCalledWith('TC', ['manager', 'officer'])
  })

  it('a user with no name is left out, never the placeholder text', async () => {
    usersStrictWithRoles.mockResolvedValue([user('m1', 'Chưa cập nhật'), user('o1', ''), user('o2', 'Hoa')])
    expect(Array.from(await careOwnerNames('TC', manager))).toEqual([['o2', 'Hoa']])
  })

  it('an unreachable directory gives no names and no error', async () => {
    usersStrictWithRoles.mockRejectedValue(new Error('down'))
    expect((await careOwnerNames('TC', manager)).size).toBe(0)
  })

  it('an adapter whose constructor throws (Keycloak not configured) gives no names and no error', async () => {
    adapter.build.mockImplementation(() => {
      throw new Error('not configured')
    })
    expect((await careOwnerNames('TC', manager)).size).toBe(0)
    expect(usersStrictWithRoles).not.toHaveBeenCalled()
  })

  it('a directory slower than 2 seconds gives no names, and the timer is cleared on success', async () => {
    jest.useFakeTimers()
    usersStrictWithRoles.mockReturnValue(new Promise(() => undefined))
    const pending = careOwnerNames('TC', manager)
    await jest.advanceTimersByTimeAsync(OWNER_NAME_TIMEOUT_MS)
    expect((await pending).size).toBe(0)
    usersStrictWithRoles.mockResolvedValue([user('m1', 'Lan')])
    expect((await careOwnerNames('TC', manager)).get('m1')).toBe('Lan')
    expect(jest.getTimerCount()).toBe(0)
  })

  it('the limit is 2 seconds', () => {
    expect(OWNER_NAME_TIMEOUT_MS).toBe(2000)
  })
})

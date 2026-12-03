/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { logger } from '@/lib/logger'
import { PUT as putRoles } from '@/app/api/members/[id]/roles/route'
import { GET as listMembers } from '@/app/api/members/route'
import { POST as invite } from '@/app/api/members/invite/route'
import { DELETE as deleteMember } from '@/app/api/members/[id]/route'

const kc = {
  getMember: jest.fn(),
  setRealmRoles: jest.fn(),
  requirePasswordUpdate: jest.fn(),
  dropPasswordUpdate: jest.fn(),
  endSessions: jest.fn(),
  registerUser: jest.fn(),
  listUsersByRole: jest.fn(),
  deleteUser: jest.fn(),
  getUserHtxCode: jest.fn(),
}
const households = {
  findByKeycloakUserId: jest.fn(),
  findOrphanedByPhone: jest.fn(),
  isPhoneTaken: jest.fn(),
  create: jest.fn(),
  linkToKeycloak: jest.fn(),
  unlinkFromKeycloak: jest.fn(),
}
const sync = jest.fn()
const telegramUnlink = jest.fn()
const zaloUnlink = jest.fn()
// The link services' unlink also erases the member's raw chat messages: a raise must never reach them.
const serviceUnlink = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/application/telegram/telegram-services', () => ({ telegramRepository: () => ({ unlinkUser: telegramUnlink }), telegramLinkService: () => ({ unlink: serviceUnlink }) }))
jest.mock('@/application/zalo/zalo-services', () => ({ zaloInboundRepository: () => ({ unlinkUser: zaloUnlink }), zaloLinkService: () => ({ unlink: serviceUnlink }) }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn(() => kc) }))
jest.mock('@/infrastructure/db/farm/PrismaHouseholdRepository', () => ({ PrismaHouseholdRepository: jest.fn(() => households) }))
jest.mock('@/infrastructure/db/farm/PrismaHtxProfileRepository', () => ({
  PrismaHtxProfileRepository: jest.fn(() => ({ findByCode: async (code: string) => ({ id: `htx-${code}`, name: code }) })),
}))
jest.mock('@/infrastructure/db/auth/PrismaMembershipRepository', () => ({ PrismaMembershipRepository: jest.fn(() => ({ sync })) }))

const signIn = (role: string, id = 'manager-1', htxCode: string | null = 'TC') =>
  (auth as jest.Mock).mockResolvedValue({ user: { id, role, roles: [role], htxCode } })
const member = (over: Record<string, unknown> = {}) => ({
  id: 'u2', htxCode: 'TC', fullName: 'Lê Văn C', phone: '0901234567', enabled: true, roles: ['officer'], ...over,
})
const put = (id: string, body: unknown) =>
  putRoles(new Request(`http://localhost/api/members/${id}/roles`, { method: 'PUT', body: JSON.stringify(body) }), { params: { id } })
const post = (body: unknown) => invite(new Request('http://localhost/api/members/invite', { method: 'POST', body: JSON.stringify(body) }), {})

beforeEach(() => {
  jest.clearAllMocks()
  for (const fn of [...Object.values(kc), telegramUnlink, zaloUnlink, serviceUnlink]) fn.mockReset()
  signIn('manager')
  kc.getMember.mockResolvedValue(member())
  households.findByKeycloakUserId.mockResolvedValue(null)
  households.findOrphanedByPhone.mockResolvedValue(null)
  households.isPhoneTaken.mockResolvedValue(false)
  households.create.mockResolvedValue({ id: 'hh-new' })
  kc.registerUser.mockResolvedValue('new-user')
  kc.requirePasswordUpdate.mockResolvedValue(true)
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('PUT /api/members/[id]/roles', () => {
  test('a member of another HTX answers 404 and changes nothing', async () => {
    kc.getMember.mockResolvedValue(member({ htxCode: 'LB' }))
    expect((await put('u2', { roles: ['farmer'] })).status).toBe(404)
    expect(kc.setRealmRoles).not.toHaveBeenCalled()
  })

  test('an unknown user answers 404', async () => {
    kc.getMember.mockResolvedValue(null)
    expect((await put('nobody', { roles: ['farmer'] })).status).toBe(404)
  })

  test('another manager answers 403', async () => {
    kc.getMember.mockResolvedValue(member({ id: 'manager-2', roles: ['manager', 'officer'] }))
    expect((await put('manager-2', { roles: ['officer'] })).status).toBe(403)
    expect(kc.setRealmRoles).not.toHaveBeenCalled()
  })

  test('only a manager may edit roles', async () => {
    for (const role of ['officer', 'farmer', 'accountant']) {
      signIn(role, 'someone')
      expect((await put('u2', { roles: ['farmer'] })).status).toBe(403)
    }
    expect(kc.setRealmRoles).not.toHaveBeenCalled()
  })

  test('an empty set for a non-manager answers 422', async () => {
    expect((await put('u2', { roles: [] })).status).toBe(422)
    expect(kc.setRealmRoles).not.toHaveBeenCalled()
  })

  test('manager and unknown role names are refused', async () => {
    expect((await put('u2', { roles: ['manager'] })).status).toBe(400)
    expect((await put('u2', { roles: ['admin'] })).status).toBe(400)
    expect((await put('u2', { roles: ['platform_admin'] })).status).toBe(400)
    expect(kc.setRealmRoles).not.toHaveBeenCalled()
  })

  test('a manager edits their own secondary roles and keeps the manager role', async () => {
    kc.getMember.mockResolvedValue(member({ id: 'manager-1', roles: ['manager', 'officer'] }))
    expect((await put('manager-1', { roles: [] })).status).toBe(200)
    expect(kc.setRealmRoles).toHaveBeenCalledWith('manager-1', [], ['officer'])
    expect(sync).toHaveBeenCalledWith('manager-1', 'htx-TC', ['manager'])
  })

  test('adds the missing roles and removes the surplus ones, only inside the three editable roles', async () => {
    kc.getMember.mockResolvedValue(member({ roles: ['officer', 'offline_access', 'uma_authorization'] }))
    const response = await put('u2', { roles: ['accountant', 'farmer'] })
    expect(response.status).toBe(200)
    expect(kc.setRealmRoles).toHaveBeenCalledWith('u2', expect.arrayContaining(['accountant', 'farmer']), ['officer'])
    expect(sync).toHaveBeenCalledWith('u2', 'htx-TC', expect.arrayContaining(['accountant', 'farmer']))
    expect((await response.json()).data.roles.sort()).toEqual(['accountant', 'farmer'])
  })

  test('adding farmer creates a household for the member', async () => {
    await put('u2', { roles: ['officer', 'farmer'] })
    expect(households.create).toHaveBeenCalledWith(expect.objectContaining({ phone: '0901234567', owner_name: 'Lê Văn C', htx_profile_id: 'htx-TC' }))
    expect(households.linkToKeycloak).toHaveBeenCalledWith('hh-new', 'u2')
  })

  test('adding farmer links an existing unlinked household with that phone', async () => {
    households.findOrphanedByPhone.mockResolvedValue({ id: 'hh-old' })
    await put('u2', { roles: ['farmer'] })
    expect(households.create).not.toHaveBeenCalled()
    expect(households.linkToKeycloak).toHaveBeenCalledWith('hh-old', 'u2')
  })

  test('adding farmer to a member who already has a household creates nothing', async () => {
    households.findByKeycloakUserId.mockResolvedValue({ id: 'hh-mine' })
    await put('u2', { roles: ['farmer'] })
    expect(households.create).not.toHaveBeenCalled()
    expect(households.linkToKeycloak).not.toHaveBeenCalled()
  })

  describe('a raise to a staff role carries the password and MFA rules of the new role (W3-26)', () => {
    test.each(['officer', 'accountant'])('a farmer-only account raised to %s must replace the PIN first, then get the role, then be signed out, with its Telegram and Zalo links cut', async (role) => {
      kc.getMember.mockResolvedValue(member({ roles: ['farmer', 'offline_access'] }))
      expect((await put('u2', { roles: ['farmer', role] })).status).toBe(200)
      expect(kc.setRealmRoles).toHaveBeenCalledWith('u2', [role], [])
      expect(kc.requirePasswordUpdate).toHaveBeenCalledWith('u2')
      expect(kc.endSessions).toHaveBeenCalledWith('u2')
      expect(telegramUnlink).toHaveBeenCalledWith({ userId: 'u2' })
      expect(zaloUnlink).toHaveBeenCalledWith('u2', expect.any(Date))
      expect(serviceUnlink).not.toHaveBeenCalled()
      const at = (fn: jest.Mock) => fn.mock.invocationCallOrder[0]
      expect(at(kc.requirePasswordUpdate)).toBeLessThan(at(kc.setRealmRoles))
      expect(at(kc.setRealmRoles)).toBeLessThan(at(kc.endSessions))
    })

    test('an officer raised to accountant keeps the password but must sign in again for the MFA of the new role', async () => {
      expect((await put('u2', { roles: ['officer', 'accountant'] })).status).toBe(200)
      expect(kc.requirePasswordUpdate).not.toHaveBeenCalled()
      expect(kc.endSessions).toHaveBeenCalledWith('u2')
      expect(telegramUnlink).toHaveBeenCalledWith({ userId: 'u2' })
    })

    test.each([
      ['an officer who also becomes farmer', ['officer'], ['officer', 'farmer']],
      ['an accountant who also becomes officer', ['accountant'], ['accountant', 'officer']],
      ['a farmer who stays farmer', ['farmer'], ['farmer']],
      ['an officer who loses the role', ['officer', 'farmer'], ['farmer']],
    ])('%s: no password change and no logout', async (_label, held, wanted) => {
      kc.getMember.mockResolvedValue(member({ roles: held }))
      expect((await put('u2', { roles: wanted })).status).toBe(200)
      expect(kc.requirePasswordUpdate).not.toHaveBeenCalled()
      expect(kc.endSessions).not.toHaveBeenCalled()
      expect(telegramUnlink).not.toHaveBeenCalled()
      expect(zaloUnlink).not.toHaveBeenCalled()
    })

    test('a manager adding a secondary role to their own account is not logged out', async () => {
      kc.getMember.mockResolvedValue(member({ id: 'manager-1', roles: ['manager'] }))
      expect((await put('manager-1', { roles: ['officer', 'accountant'] })).status).toBe(200)
      expect(kc.requirePasswordUpdate).not.toHaveBeenCalled()
      expect(kc.endSessions).not.toHaveBeenCalled()
    })

    describe('a failed raise leaves the account exactly as it was, and answers in Vietnamese', () => {
      const MESSAGE = 'Không đổi được vai lúc này, vai cũ được giữ nguyên. Vui lòng thử lại.'
      const failed = async (roles: string[]) => {
        const response = await put('u2', { roles })
        expect(response.status).toBe(422)
        expect((await response.json()).error.message).toBe(MESSAGE)
        expect(sync).not.toHaveBeenCalledWith('u2', expect.anything(), expect.anything())
      }

      test('the password update fails: no role was changed', async () => {
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        kc.requirePasswordUpdate.mockRejectedValue(new Error('keycloak down'))
        await failed(['farmer', 'officer'])
        expect(kc.setRealmRoles).not.toHaveBeenCalled()
        expect(kc.endSessions).not.toHaveBeenCalled()
      })

      test('ending the sessions fails while a role is removed: both the added and the removed role are restored, and the PIN change is undone', async () => {
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        kc.endSessions.mockRejectedValue(new Error('keycloak down'))
        await failed(['officer'])
        expect(kc.setRealmRoles).toHaveBeenNthCalledWith(1, 'u2', ['officer'], ['farmer'])
        expect(kc.setRealmRoles).toHaveBeenLastCalledWith('u2', ['farmer'], ['officer'])
        expect(kc.dropPasswordUpdate).toHaveBeenCalledWith('u2')
      })

      test('a Telegram or Zalo unlink that fails undoes the raise too', async () => {
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        zaloUnlink.mockRejectedValue(new Error('db down'))
        await failed(['farmer', 'officer'])
        expect(kc.setRealmRoles).toHaveBeenLastCalledWith('u2', [], ['officer'])
        expect(kc.dropPasswordUpdate).toHaveBeenCalledWith('u2')
        // The raise is rolled back after the Telegram link was cut: no message of the member was erased on the way.
        expect(serviceUnlink).not.toHaveBeenCalled()
      })

      test('a password update the member already had is not dropped by the undo', async () => {
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        kc.requirePasswordUpdate.mockResolvedValue(false)
        kc.endSessions.mockRejectedValue(new Error('keycloak down'))
        await failed(['farmer', 'officer'])
        expect(kc.dropPasswordUpdate).not.toHaveBeenCalled()
      })

      test('the best-effort closing keeps going when it fails itself, and the answer does not change', async () => {
        const logged = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        kc.endSessions.mockRejectedValue(new Error('keycloak down'))
        kc.setRealmRoles.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('still down'))
        telegramUnlink.mockRejectedValue(new Error('db down'))
        const response = await put('u2', { roles: ['farmer', 'officer'] })
        expect(response.status).toBe(422)
        expect(zaloUnlink).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(logged.mock.calls)).not.toMatch(/db down|still down|keycloak down/)
        logged.mockRestore()
      })

      test('an undo that fails too: the forced password change stays, the answer says plainly the change could not be undone, and the log holds only the account id', async () => {
        const logged = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
        kc.getMember.mockResolvedValue(member({ roles: ['farmer'] }))
        kc.endSessions.mockRejectedValue(new Error('keycloak down'))
        kc.setRealmRoles.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('still down'))
        const response = await put('u2', { roles: ['farmer', 'officer'] })
        expect(response.status).toBe(422)
        expect((await response.json()).error.message).toBe('Không đổi được vai và cũng không hoàn tác được. Hãy kiểm tra lại tài khoản này.')
        expect(kc.dropPasswordUpdate).not.toHaveBeenCalled()
        // Best effort: the sessions are ended and the chat links cut once more, whatever the earlier failures.
        expect(kc.endSessions).toHaveBeenCalledTimes(2)
        expect(telegramUnlink).toHaveBeenCalledTimes(1)
        expect(zaloUnlink).toHaveBeenCalledTimes(1)
        expect(serviceUnlink).not.toHaveBeenCalled()
        expect(JSON.stringify(logged.mock.calls)).toContain('u2')
        expect(JSON.stringify(logged.mock.calls)).not.toMatch(/still down|keycloak down/)
        logged.mockRestore()
      })
    })
  })

  test('removing farmer keeps the household and its history', async () => {
    kc.getMember.mockResolvedValue(member({ roles: ['farmer', 'officer'] }))
    expect((await put('u2', { roles: ['officer'] })).status).toBe(200)
    expect(kc.setRealmRoles).toHaveBeenCalledWith('u2', [], ['farmer'])
    expect(households.unlinkFromKeycloak).not.toHaveBeenCalled()
    expect(households.create).not.toHaveBeenCalled()
  })
})

describe('GET /api/members', () => {
  test('groups one person with several roles into one row and includes managers', async () => {
    const person = (id: string, name: string) => ({ id, full_name: name, email: name, phone: id, is_active: true, createdTimestamp: 1 })
    kc.listUsersByRole.mockImplementation(async (role: string) =>
      ({
        farmer: [person('u1', 'Hùng'), person('u2', 'Lan')],
        officer: [person('u1', 'Hùng')],
        accountant: [],
        manager: [person('m1', 'Giám đốc')],
      } as Record<string, unknown[]>)[role] ?? []
    )
    const body = await (await listMembers(new Request('http://localhost/api/members'), {})).json()
    expect(body.data).toHaveLength(3)
    const hung = body.data.find((m: { id: string }) => m.id === 'u1')
    expect(hung.roles).toEqual(['officer', 'farmer'])
    expect(hung.role).toBe('officer')
    expect(body.data.find((m: { id: string }) => m.id === 'm1').roles).toEqual(['manager'])
  })

  test('the role filter keeps the people who hold that role among their roles', async () => {
    const person = (id: string) => ({ id, full_name: id, email: id, phone: id, is_active: true })
    kc.listUsersByRole.mockImplementation(async (role: string) => (role === 'farmer' || role === 'officer' ? [person('u1')] : role === 'manager' ? [person('m1')] : []))
    const body = await (await listMembers(new Request('http://localhost/api/members?role=manager'), {})).json()
    expect(body.data.map((m: { id: string }) => m.id)).toEqual(['m1'])
  })
})

describe('POST /api/members/invite', () => {
  const base = { fullName: 'Nguyễn Văn A', phone: '0901234567', pin: 'Kx7!mQ2pZ4' }
  const farmerPin = '482915'

  test('a person can be invited with several roles, and a household is created for farmer', async () => {
    const response = await post({ ...base, roles: ['farmer', 'accountant'] })
    expect(response.status).toBe(201)
    expect(kc.registerUser).toHaveBeenCalledWith(expect.objectContaining({ htxCode: 'TC' }), ['farmer', 'accountant'], true)
    expect(households.create).toHaveBeenCalled()
    expect(sync).toHaveBeenCalledWith('new-user', 'htx-TC', ['farmer', 'accountant'])
  })

  test('accountant alone is allowed and creates no household', async () => {
    expect((await post({ ...base, role: 'accountant' })).status).toBe(201)
    expect(kc.registerUser).toHaveBeenCalledWith(expect.anything(), ['accountant'], true)
    expect(households.create).not.toHaveBeenCalled()
  })

  test('role alone still works as before', async () => {
    expect((await post({ ...base, role: 'officer' })).status).toBe(201)
    expect(kc.registerUser).toHaveBeenCalledWith(expect.anything(), ['officer'], true)
  })

  test('manager and platform_admin cannot be invited', async () => {
    expect((await post({ ...base, roles: ['manager'] })).status).toBe(400)
    expect((await post({ ...base, roles: ['platform_admin'] })).status).toBe(400)
    expect((await post({ ...base, roles: [] })).status).toBe(400)
    expect(kc.registerUser).not.toHaveBeenCalled()
  })

  test('a farmer with a weak PIN is refused before any Keycloak call', async () => {
    const response = await post({ ...base, pin: '123456', role: 'farmer' })
    expect(response.status).toBe(400)
    expect((await response.json()).error.message).toBe('Mã PIN quá dễ đoán, hãy chọn 6 chữ số khác')
    expect(kc.registerUser).not.toHaveBeenCalled()
  })

  test('a farmer alone still takes a good 6-digit PIN, as before', async () => {
    expect((await post({ ...base, pin: farmerPin, role: 'farmer' })).status).toBe(201)
    expect(kc.registerUser).toHaveBeenCalledWith(expect.objectContaining({ pin: farmerPin }), ['farmer'], true)
  })

  test('a farmer PIN must be 6 digits', async () => {
    const response = await post({ ...base, pin: 'abc123', role: 'farmer' })
    expect(response.status).toBe(400)
    expect((await response.json()).error.message).toBe('Mã PIN phải gồm 6 chữ số')
    expect(kc.registerUser).not.toHaveBeenCalled()
  })

  test('invite refuses a weak staff password', async () => {
    const TOO_SHORT = 'Mật khẩu nhân viên phải có ít nhất 10 ký tự'
    const WEAK = 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác'
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ role: 'accountant', pin: '123456' }, TOO_SHORT],
      [{ role: 'accountant', pin: 'aaaaaa' }, TOO_SHORT],
      [{ role: 'officer', pin: 'Kx7!mQ2pZ' }, TOO_SHORT],
      [{ role: 'accountant', pin: '1234567890' }, WEAK],
      [{ role: 'officer', pin: 'Password123' }, WEAK],
      [{ roles: ['farmer', 'accountant'], pin: '482915' }, TOO_SHORT],
      [{ roles: ['officer', 'farmer'], pin: '111111' }, TOO_SHORT],
      [{ role: 'officer', pin: '0901234567' }, WEAK],
    ]
    for (const [override, message] of cases) {
      const response = await post({ ...base, ...override })
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: { code: 'VALIDATION_ERROR', message } })
    }
    expect(kc.registerUser).not.toHaveBeenCalled()
  })

  test('a staff password of exactly 10 characters is accepted, also for a person who is farmer too', async () => {
    expect((await post({ ...base, role: 'officer', pin: 'Kx7!mQ2pZ4' })).status).toBe(201)
    expect((await post({ ...base, roles: ['farmer', 'accountant'], pin: 'Kx7!mQ2pZ4' })).status).toBe(201)
    expect(kc.registerUser).toHaveBeenCalledTimes(2)
  })

  test('only the manager can invite', async () => {
    signIn('officer', 'o1')
    expect((await post({ ...base, role: 'farmer' })).status).toBe(403)
  })
})

describe('DELETE /api/members/[id]', () => {
  test('a manager account cannot be deleted through the member list', async () => {
    kc.getUserHtxCode.mockResolvedValue('TC')
    kc.getMember.mockResolvedValue(member({ id: 'manager-2', roles: ['manager'] }))
    const response = await deleteMember(new Request('http://localhost/api/members/manager-2', { method: 'DELETE' }), { params: { id: 'manager-2' } })
    expect(response.status).toBe(403)
    expect(kc.deleteUser).not.toHaveBeenCalled()
  })
})

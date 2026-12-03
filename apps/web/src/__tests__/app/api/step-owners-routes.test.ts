/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as list } from '@/app/api/step-owners/route'
import { PUT as put } from '@/app/api/step-owners/[stepCode]/route'
import { requireTenant } from '@/lib/api/tenant'

const owners = { list: jest.fn(), upsert: jest.fn() }
const listUsersByRole = jest.fn()

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresStepOwnerRepository', () => ({ PostgresStepOwnerRepository: jest.fn(() => owners) }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn(() => ({ activeRoster: jest.fn().mockResolvedValue([]) })) }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn(() => ({ listUsersByRole })) }))

const as = (role: string, userId = 'm1', htxCode = 'TC') => (requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode, htxProfileId: 'p1' })
const ctx = (stepCode: string) => ({ params: Promise.resolve({ stepCode }) })
const req = (body?: unknown) => new Request('http://web/x', { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) })
const body = { accountable_user_id: 'm1', backup_user_id: 'm2' }

describe('step owners API', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    as('manager')
    // a distinct cooperative per test keeps the directory's cache apart
    listUsersByRole.mockImplementation(async (role: string, htx: string) =>
      role === 'manager' && htx !== 'T-EMPTY' ? [{ id: 'm1', full_name: 'Quản lý 1', is_active: true }, { id: 'm2', full_name: 'Quản lý 2', is_active: true }, { id: 'm3', full_name: 'Nghỉ', is_active: false }] : [])
  })

  test.each(['officer', 'accountant', 'farmer'])('the %s role is 403 on both routes and nothing is read or written', async (role) => {
    as(role)
    expect((await list(req(), {})).status).toBe(403)
    expect((await put(req(body), ctx('S7'))).status).toBe(403)
    expect(owners.list).not.toHaveBeenCalled()
    expect(owners.upsert).not.toHaveBeenCalled()
  })

  test('GET lists every pilot step with its owner and backup (null when none), for the caller cooperative only', async () => {
    as('manager', 'm1', 'T-LIST')
    owners.list.mockResolvedValue([{ step: 'S7', accountableUserId: 'm1', backupUserId: 'm2' }])
    const res = await list(req(), {})
    expect(owners.list).toHaveBeenCalledWith('T-LIST')
    const steps = (await res.json()).steps
    expect(steps.map((x: { step_code: string }) => x.step_code)).toEqual(['S7']) // only steps that use acceptance
    expect(steps.find((s: { step_code: string }) => s.step_code === 'S7')).toMatchObject({ accountable_role: 'manager', accountable_user_id: 'm1', backup_user_id: 'm2' })
  })

  test('PUT sets the owner and backup of a step with the actor, in the caller cooperative', async () => {
    as('manager', 'm1', 'T-PUT')
    owners.upsert.mockResolvedValue({ step: 'S7', accountableUserId: 'm1', backupUserId: 'm2' })
    const res = await put(req(body), ctx('S7'))
    expect(res.status).toBe(200)
    expect(owners.upsert).toHaveBeenCalledWith('T-PUT', 'S7', 'm1', 'm2', 'user:m1')
    expect((await res.json()).step).toMatchObject({ step_code: 'S7', accountable_user_id: 'm1', backup_user_id: 'm2' })
    owners.upsert.mockResolvedValue({ step: 'S7', accountableUserId: 'm2', backupUserId: null })
    expect((await put(req({ accountable_user_id: 'm2', backup_user_id: null }), ctx('S7'))).status).toBe(200)
  })

  test('a user of another cooperative, an inactive or unknown user, or the wrong role is refused (422) and nothing is written', async () => {
    as('manager', 'm1', 'T-BAD')
    for (const bad of [
      { accountable_user_id: 'foreign', backup_user_id: null },
      { accountable_user_id: 'm1', backup_user_id: 'foreign' },
      { accountable_user_id: 'm3', backup_user_id: null }, // inactive
    ]) {
      const res = await put(req(bad), ctx('S7'))
      expect(res.status).toBe(422)
      expect((await res.json()).error.code).toBe('INVALID_STEP_OWNER')
    }
    expect(owners.upsert).not.toHaveBeenCalled()
  })

  test('a step that does not use acceptance (money steps S5, S9, S10 included) is refused with 422 and nothing is written', async () => {
    as('manager', 'm1', 'T-MONEY')
    for (const step of ['S9', 'S5', 'S10', 'S4', 'S8']) {
      const res = await put(req(body), ctx(step))
      expect(res.status).toBe(422)
      expect((await res.json()).error.code).toBe('INVALID_STEP_OWNER')
    }
    expect(owners.upsert).not.toHaveBeenCalled()
    expect(owners.list).not.toHaveBeenCalled()
  })

  test('the backup must differ from the owner; an unknown step is 404; a bad body is 400', async () => {
    as('manager', 'm1', 'T-VAL')
    expect((await put(req({ accountable_user_id: 'm1', backup_user_id: 'm1' }), ctx('S7'))).status).toBe(422)
    expect((await put(req(body), ctx('S11'))).status).toBe(404)
    expect((await put(req({ accountable_user_id: 'm1' }), ctx('S7'))).status).toBe(400)
    expect((await put(req({ ...body, extra: 1 }), ctx('S7'))).status).toBe(400)
    expect((await put(req(), ctx('S7'))).status).toBe(400)
    expect(owners.upsert).not.toHaveBeenCalled()
  })

  test('with Keycloak down the answer is 503, never an accepted unverified user', async () => {
    as('manager', 'm1', 'T-DOWN')
    listUsersByRole.mockRejectedValue(new Error('down'))
    expect((await put(req(body), ctx('S7'))).status).toBe(503)
    expect(owners.upsert).not.toHaveBeenCalled()
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET } from '@/app/api/anomaly/drilldown/assignees/route'
import { PolicyCheckUnavailableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const usersStrictWithRoles = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn() }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn() }))
jest.mock('@/application/agent/staff/StaffAssigneeDirectory', () => ({ StaffAssigneeDirectory: jest.fn(() => ({ usersStrictWithRoles })) }))

const get = (query: string) => GET(new Request(`http://x/api/anomaly/drilldown/assignees${query}`), {})
const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc' })
const before = process.env.DXOS_ANOMALY_DRILLDOWN

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_ANOMALY_DRILLDOWN = '1'
  signIn('manager')
  usersStrictWithRoles.mockResolvedValue([{ kind: 'user', ref: 'user:acc-1', name: 'Kế toán Hoa', role: 'accountant', department: 'x', email: 'a@b.c' }])
})
afterAll(() => {
  if (before === undefined) delete process.env.DXOS_ANOMALY_DRILLDOWN
  else process.env.DXOS_ANOMALY_DRILLDOWN = before
})

describe('GET /api/anomaly/drilldown/assignees', () => {
  it.each(['unset', '0', 'false', ''])('404 with the switch off, before the session is read (switch %p)', async (value) => {
    if (value === 'unset') delete process.env.DXOS_ANOMALY_DRILLDOWN
    else process.env.DXOS_ANOMALY_DRILLDOWN = value
    expect((await get('?signal=ticket.void_rate')).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(usersStrictWithRoles).not.toHaveBeenCalled()
  })

  it.each(['officer', 'accountant', 'farmer'])('403 for %s, also with a bad signal, and the directory is never asked', async (role) => {
    signIn(role)
    expect((await get('?signal=ticket.void_rate')).status).toBe(403)
    expect((await get('?signal=nope&htx_code=X')).status).toBe(403)
    expect((await get('')).status).toBe(403)
    expect(usersStrictWithRoles).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing signal', ''],
    ['an unknown signal', '?signal=leaf.net_kg'],
    ['a repeated signal', '?signal=ticket.void_rate&signal=ticket.void_rate'],
    ['an extra parameter', '?signal=ticket.void_rate&htx_code=OTHER'],
    ['a role parameter', '?signal=ticket.void_rate&role=officer'],
  ])('400 for %s, directory never asked', async (_name, query) => {
    const res = await get(query)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(usersStrictWithRoles).not.toHaveBeenCalled()
  })

  it.each([
    ['ticket.void_rate', 'accountant'],
    ['batch.out_of_band_rate', 'officer'],
  ])('%s: asks the directory once for the session cooperative and the owner role, and answers only ref and name', async (signal, role) => {
    const res = await get(`?signal=${signal}`)
    expect(res.status).toBe(200)
    expect(usersStrictWithRoles).toHaveBeenCalledTimes(1)
    expect(usersStrictWithRoles).toHaveBeenCalledWith('TC', [role])
    expect(await res.json()).toEqual({ data: { owner_role: role, assignees: [{ ref: 'user:acc-1', name: 'Kế toán Hoa' }] } })
  })

  it('an empty list is a normal 200', async () => {
    usersStrictWithRoles.mockResolvedValue([])
    const res = await get('?signal=ticket.void_rate')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { owner_role: 'accountant', assignees: [] } })
  })

  it('503 POLICY_CHECK_UNAVAILABLE when the directory cannot be asked, not an empty list', async () => {
    usersStrictWithRoles.mockRejectedValue(new PolicyCheckUnavailableError())
    const res = await get('?signal=ticket.void_rate')
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatchObject({ code: 'POLICY_CHECK_UNAVAILABLE' })
  })
})

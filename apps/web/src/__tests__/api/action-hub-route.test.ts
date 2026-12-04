/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { ForbiddenError } from '@/domain/errors'
import { GET } from '@/app/api/action-hub/route'

const execute = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/api/action-hub', () => ({ actionHubUseCase: jest.fn(() => ({ execute })) }))

const signIn = (role: string, extra: object = {}) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', ...extra })
const get = (query = '') => GET(new Request(`http://x/api/action-hub${query}`), {})
const before = process.env.DXOS_ACTION_HUB

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_ACTION_HUB = '1'
  execute.mockResolvedValue({ role: 'manager', asOf: 'now', neutral: false, blocks: [], top: [{ id: 't', goalKey: 'g_a', goalLabelVi: 'Tăng sản lượng' }], kpis: [] })
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_ACTION_HUB; else process.env.DXOS_ACTION_HUB = before })

describe('GET /api/action-hub', () => {
  it.each(['unset', '0', 'false', ''])('404 with the switch off, before the session and before any read (switch %p)', async (value) => {
    if (value === 'unset') delete process.env.DXOS_ACTION_HUB
    else process.env.DXOS_ACTION_HUB = value
    signIn('manager')
    expect((await get()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it.each(['manager', 'officer', 'accountant'])('answers 200 with the shape for a %s, bound to the session user and cooperative', async (role) => {
    signIn(role, { enabledPacks: ['tea-core'] })
    const res = await get()
    expect(res.status).toBe(200)
    const data = (await res.json()).data
    expect(Object.keys(data).sort()).toEqual(['asOf', 'blocks', 'kpis', 'neutral', 'role', 'top'])
    expect(data.top[0]).toHaveProperty('goalLabelVi', 'Tăng sản lượng')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0][0]).toEqual({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', enabledPacks: ['tea-core'] })
    expect(execute.mock.calls[0][1]).toBeInstanceOf(Date)
  })

  it('a farmer gets the guard refusal and nothing is read', async () => {
    signIn('farmer')
    expect((await get()).status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
  })

  it('a signed-out caller is refused by the session guard', async () => {
    ;(requireTenant as jest.Mock).mockRejectedValue(new ForbiddenError('Forbidden'))
    expect((await get()).status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
  })

  it('nothing in the query selects another user or cooperative: any query key is 400', async () => {
    signIn('manager')
    for (const q of ['?htx_code=ST', '?htxProfileId=other', '?userId=u-2', '?role=manager']) expect((await get(q)).status).toBe(400)
    expect(execute).not.toHaveBeenCalled()
  })
})

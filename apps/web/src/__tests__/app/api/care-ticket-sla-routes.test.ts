/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as list } from '@/app/api/care/tickets/route'
import { GET as stats } from '@/app/api/care/tickets/stats/route'
import { POST as pause } from '@/app/api/care/tickets/[id]/pause/route'
import { POST as resume } from '@/app/api/care/tickets/[id]/resume/route'
import { POST as reopen } from '@/app/api/care/tickets/[id]/reopen/route'
import { ConflictError, NotFoundError, UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const ops = { pause: jest.fn(), resume: jest.fn(), reopen: jest.fn(), list: jest.fn(), stats: jest.fn() }
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/care/care-services', () => ({ careTicketOps: () => ops }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const none = { params: Promise.resolve({}) }
const post = (body?: unknown) => new Request('http://web/x', { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const get = (query = '') => new Request(`http://web/x${query}`)
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1' })

const routes: [string, () => Promise<Response>][] = [
  ['list', () => list(get(), none)],
  ['stats', () => stats(get('?from=2026-12-01&to=2026-12-08'), none)],
  ['pause', () => pause(post({ reason_code: 'waiting_customer' }), ctx)],
  ['resume', () => resume(post(), ctx)],
  ['reopen', () => reopen(post({ reason_code: 'not_resolved' }), ctx)],
]

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_CARE_TICKETS = '1'
  as('manager')
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe.each(routes)('%s', (_name, call) => {
  it('answers 404 with the switch off, before the session or the service is touched', async () => {
    delete process.env.DXOS_CARE_TICKETS
    expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    for (const fn of Object.values(ops)) expect(fn).not.toHaveBeenCalled()
  })

  it.each(['farmer', 'accountant'])('refuses %s with 403', async (role) => {
    as(role)
    expect((await call()).status).toBe(403)
    for (const fn of Object.values(ops)) expect(fn).not.toHaveBeenCalled()
  })
})

describe('pause, resume, reopen', () => {
  it('pass the cooperative and the actor from the token, never from the request', async () => {
    ops.pause.mockResolvedValue(undefined)
    expect((await pause(post({ reason_code: 'waiting_internal', htx_code: 'OTHER' }), ctx)).status).toBe(200)
    expect(ops.pause).toHaveBeenCalledWith('TC', ID, { id: 'u1', role: 'manager' }, 'waiting_internal')
  })

  it('an officer may act', async () => {
    as('officer')
    ops.resume.mockResolvedValue(undefined)
    expect((await resume(post(), ctx)).status).toBe(200)
    expect(ops.resume).toHaveBeenCalledWith('TC', ID, { id: 'u1', role: 'officer' })
  })

  it('maps a missing reason code to 422, a wrong state to 409 and another cooperative to 404', async () => {
    ops.reopen.mockRejectedValueOnce(new UnprocessableError('REASON_CODE_REQUIRED', 'x'))
    const missing = await reopen(post({}), ctx)
    expect(missing.status).toBe(422)
    expect((await missing.json()).error.code).toBe('REASON_CODE_REQUIRED')
    ops.pause.mockRejectedValueOnce(new ConflictError('TICKET_TRANSITION', 'x'))
    const conflict = await pause(post({ reason_code: 'other' }), ctx)
    expect(conflict.status).toBe(409)
    expect((await conflict.json()).error.code).toBe('TICKET_TRANSITION')
    ops.reopen.mockRejectedValueOnce(new ConflictError('TICKET_ALREADY_OPEN', 'x'))
    expect((await (await reopen(post({ reason_code: 'other' }), ctx)).json()).error.code).toBe('TICKET_ALREADY_OPEN')
    ops.pause.mockRejectedValueOnce(new NotFoundError('x'))
    expect((await pause(post({ reason_code: 'other' }), ctx)).status).toBe(404)
  })

  it('a body that is not JSON reaches the service as no code (422 there)', async () => {
    ops.reopen.mockResolvedValue(undefined)
    await reopen(new Request('http://web/x', { method: 'POST', body: '{nope' }), ctx)
    expect(ops.reopen).toHaveBeenCalledWith('TC', ID, expect.anything(), undefined)
  })

  it('refuses an id that is not a uuid', async () => {
    expect((await resume(post(), { params: Promise.resolve({ id: 'x' }) })).status).toBe(400)
  })
})

describe('list and stats', () => {
  it.each(['1', undefined])('the list items carry no dataStatus key, as before the Action Hub (DXOS_ACTION_HUB %p)', async (hub) => {
    if (hub === undefined) delete process.env.DXOS_ACTION_HUB
    else process.env.DXOS_ACTION_HUB = hub
    ops.list.mockResolvedValue({ items: [{ id: 't1', sessionId: 's1', status: 'open', dataStatus: 'synthetic' }], nextCursor: null })
    const body = await (await list(get(), none)).json()
    expect(body).toEqual({ data: { items: [{ id: 't1', sessionId: 's1', status: 'open' }], nextCursor: null } })
    expect('dataStatus' in body.data.items[0]).toBe(false)
    delete process.env.DXOS_ACTION_HUB
  })

  it('list defaults to open tickets from the start, and a sla filter forces open', async () => {
    ops.list.mockResolvedValue({ items: [], nextCursor: null })
    await list(get(), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: undefined, cursor: 0 })
    await list(get('?status=closed&sla=breached&cursor=50'), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: 'breached', cursor: 50 })
    expect((await list(get('?sla=late'), none)).status).toBe(400)
  })

  it('stats is for the manager only', async () => {
    as('officer')
    expect((await stats(get('?from=2026-12-01&to=2026-12-08'), none)).status).toBe(403)
    as('manager')
    ops.stats.mockResolvedValue({ window: {} })
    expect((await stats(get('?from=2026-12-01&to=2026-12-08'), none)).status).toBe(200)
    expect(ops.stats).toHaveBeenCalledWith('TC', '2026-12-01', '2026-12-08')
    expect((await stats(get('?from=2026-12-01'), none)).status).toBe(400)
  })
})

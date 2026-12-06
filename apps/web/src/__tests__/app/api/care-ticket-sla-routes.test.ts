/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { dynamic as listDynamic, GET as list } from '@/app/api/care/tickets/route'
import { dynamic as statsDynamic, GET as stats } from '@/app/api/care/tickets/stats/route'
import { dynamic as summaryDynamic, GET as summary } from '@/app/api/care/tickets/summary/route'
import { POST as pause } from '@/app/api/care/tickets/[id]/pause/route'
import { POST as resume } from '@/app/api/care/tickets/[id]/resume/route'
import { POST as reopen } from '@/app/api/care/tickets/[id]/reopen/route'
import { ConflictError, NotFoundError, UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const ops = { pause: jest.fn(), resume: jest.fn(), reopen: jest.fn(), list: jest.fn(), stats: jest.fn(), summary: jest.fn() }
const ownerNames = jest.fn()
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/care/care-services', () => ({ careTicketOps: () => ops, careOwnerNames: (...a: unknown[]) => ownerNames(...a) }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const none = { params: Promise.resolve({}) }
const post = (body?: unknown) => new Request('http://web/x', { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const get = (query = '') => new Request(`http://web/x${query}`)
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1' })

const routes: [string, () => Promise<Response>][] = [
  ['list', () => list(get(), none)],
  ['stats', () => stats(get('?from=2026-12-01&to=2026-12-08'), none)],
  ['summary', () => summary(get(), none)],
  ['pause', () => pause(post({ reason_code: 'waiting_customer' }), ctx)],
  ['resume', () => resume(post(), ctx)],
  ['reopen', () => reopen(post({ reason_code: 'not_resolved' }), ctx)],
]

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_CARE_TICKETS = '1'
  as('manager')
})

it('marks runtime flag-gated GET handlers as force-dynamic', () => {
  expect(listDynamic).toBe('force-dynamic')
  expect(statsDynamic).toBe('force-dynamic')
  expect(summaryDynamic).toBe('force-dynamic')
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
  const item = (over: Record<string, unknown> = {}) => ({ id: 't1', sessionId: 's1', status: 'open', ownerUserId: null, dataStatus: null, ...over })

  it.each([
    [undefined, 'real', 'real'],
    [undefined, null, 'insufficient_evidence'],
    [undefined, 'synthetic', 'synthetic'],
    ['1', 'real', 'synthetic'],
  ])('dataStatus: DXOS_DEMO_REALM %p, stored %p gives %p', async (demo, stored, expected) => {
    if (demo === undefined) delete process.env.DXOS_DEMO_REALM
    else process.env.DXOS_DEMO_REALM = demo
    ops.list.mockResolvedValue({ items: [item({ dataStatus: stored })], nextCursor: null })
    const body = await (await list(get(), none)).json()
    delete process.env.DXOS_DEMO_REALM
    expect(body.data.items[0].dataStatus).toBe(expected)
  })

  it('ownerName comes from the cooperative directory, null for no owner, a departed owner or an unreachable directory', async () => {
    ops.list.mockResolvedValue({ items: [item({ id: 'a', ownerUserId: 'u1' }), item({ id: 'b', ownerUserId: 'gone' }), item({ id: 'c' })], nextCursor: null })
    ownerNames.mockResolvedValue(new Map([['u1', 'Lan']]))
    const body = await (await list(get(), none)).json()
    expect(body.data.items.map((i: { ownerName: string | null }) => i.ownerName)).toEqual(['Lan', null, null])
    expect(ownerNames).toHaveBeenCalledWith('TC', { id: 'u1', role: 'manager' })
    ownerNames.mockClear()
    ops.list.mockResolvedValue({ items: [item()], nextCursor: null })
    await list(get(), none)
    expect(ownerNames).not.toHaveBeenCalled()
  })

  it('an officer gets ownerName only for tickets they own; the others are null and the owner id is unchanged', async () => {
    as('officer')
    ops.list.mockResolvedValue({ items: [item({ id: 'a', ownerUserId: 'u1' }), item({ id: 'b', ownerUserId: 'u2' })], nextCursor: null })
    ownerNames.mockResolvedValue(new Map([['u1', 'Lan'], ['u2', 'Mai']]))
    const items = (await (await list(get(), none)).json()).data.items
    expect(items.map((i: { ownerName: string | null }) => i.ownerName)).toEqual(['Lan', null])
    expect(items.map((i: { ownerUserId: string }) => i.ownerUserId)).toEqual(['u1', 'u2'])
    expect(ownerNames).toHaveBeenCalledWith('TC', { id: 'u1', role: 'officer' })
    ownerNames.mockClear()
    ops.list.mockResolvedValue({ items: [item({ ownerUserId: 'u2' })], nextCursor: null })
    expect((await (await list(get(), none)).json()).data.items[0].ownerName).toBeNull()
    expect(ownerNames).not.toHaveBeenCalled() // nobody of this page is theirs: the directory is not asked
  })

  it('a missing name stays null (the directory gave none)', async () => {
    ops.list.mockResolvedValue({ items: [item({ ownerUserId: 'u1' })], nextCursor: null })
    ownerNames.mockResolvedValue(new Map())
    expect((await (await list(get(), none)).json()).data.items[0].ownerName).toBeNull()
  })

  it('topic and owner=me reach the service; the caller id is the token user, a bad topic or owner is 400', async () => {
    ops.list.mockResolvedValue({ items: [], nextCursor: null })
    await list(get('?topic=complaint&owner=me'), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: undefined, topic: 'complaint', ownerUserId: 'u1', cursor: 0 })
    await list(get('?topic=none'), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: undefined, topic: 'none', ownerUserId: undefined, cursor: 0 })
    for (const q of ['?topic=sales', '?topic=', '?owner=u2']) expect((await list(get(q), none)).status).toBe(400)
  })

  it('the role is checked before the query string is read', async () => {
    as('farmer')
    expect((await list(get('?topic=bad'), none)).status).toBe(403)
    expect((await summary(get('?x=1'), none)).status).toBe(403)
  })

  it('summary answers the counts and marks a demo installation synthetic', async () => {
    ops.summary.mockResolvedValue({ open: 2, partial: false, dataStatus: 'real' })
    expect(await (await summary(get(), none)).json()).toEqual({ data: { open: 2, partial: false, dataStatus: 'real' } })
    expect(ops.summary).toHaveBeenCalledWith('TC')
    process.env.DXOS_DEMO_REALM = '1'
    expect((await (await summary(get(), none)).json()).data.dataStatus).toBe('synthetic')
    delete process.env.DXOS_DEMO_REALM
  })

  it('list defaults to open tickets from the start, and a sla filter forces open', async () => {
    ops.list.mockResolvedValue({ items: [], nextCursor: null })
    await list(get(), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: undefined, topic: undefined, ownerUserId: undefined, cursor: 0 })
    await list(get('?status=closed&sla=breached&cursor=50'), none)
    expect(ops.list).toHaveBeenLastCalledWith('TC', { status: 'open', sla: 'breached', topic: undefined, ownerUserId: undefined, cursor: 50 })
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

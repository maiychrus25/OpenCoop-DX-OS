/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as list, POST as create } from '@/app/api/workspace/notes/route'
import { DELETE as archive, PATCH as patch } from '@/app/api/workspace/notes/[id]/route'
import { NotFoundError, UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const svc = { list: jest.fn(), create: jest.fn(), update: jest.fn(), archive: jest.fn() }
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/notes/quick-note-services', () => ({ quickNotes: () => svc }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const none = { params: Promise.resolve({}) }
const send = (method: string, body?: unknown, query = '') =>
  new Request(`http://web/api/workspace/notes${query}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1' })
const NOTE = { id: ID, content: 'x', tags: [], triageState: 'inbox', linkedTaskId: null, dataStatus: 'real', createdAt: 'a', updatedAt: 'b' }

const routes: [string, () => Promise<Response>][] = [
  ['GET list', () => list(send('GET'), none)],
  ['POST create', () => create(send('POST', { content: 'gọi khách' }), none)],
  ['PATCH update', () => patch(send('PATCH', { content: 'sửa' }), ctx)],
  ['DELETE archive', () => archive(send('DELETE'), ctx)],
]

beforeEach(() => {
  jest.resetAllMocks()
  process.env.DXOS_QUICK_NOTES = '1'
  as('manager')
  svc.list.mockResolvedValue([NOTE])
  svc.create.mockResolvedValue(NOTE)
  svc.update.mockResolvedValue(NOTE)
  svc.archive.mockResolvedValue({ ...NOTE, triageState: 'archived' })
})
afterAll(() => {
  delete process.env.DXOS_QUICK_NOTES
})

describe.each(routes)('%s', (_name, call) => {
  it('answers 404 with the switch off, before the session or the service is touched', async () => {
    delete process.env.DXOS_QUICK_NOTES
    expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled()
  })

  it('answers 404 for any other value of the switch', async () => {
    process.env.DXOS_QUICK_NOTES = '0'
    expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
  })

  it('refuses a farmer with 403 and never reaches the service', async () => {
    as('farmer')
    expect((await call()).status).toBe(403)
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled()
  })

  it.each(['manager', 'officer', 'accountant'])('lets %s in, as the owner taken from the session', async (role) => {
    as(role)
    expect((await call()).status).toBeLessThan(300)
    const used = Object.values(svc).find((fn) => fn.mock.calls.length > 0)!
    expect(used.mock.calls[0][0]).toEqual({ htxCode: 'TC', userId: 'u1', role })
  })
})

describe('GET /api/workspace/notes', () => {
  it('returns the notes and passes the state and page from the query', async () => {
    const res = await list(send('GET', undefined, '?state=waiting&limit=20&offset=40'), none)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { notes: [NOTE] } })
    expect(svc.list).toHaveBeenCalledWith({ htxCode: 'TC', userId: 'u1', role: 'manager' }, { state: 'waiting', limit: 20, offset: 40 })
  })

  it('ignores an owner named in the query', async () => {
    await list(send('GET', undefined, '?htx_code=OTHER&user_id=u2&role=officer'), none)
    expect(svc.list).toHaveBeenCalledWith({ htxCode: 'TC', userId: 'u1', role: 'manager' }, { state: undefined, limit: undefined, offset: undefined })
  })

  it('refuses an unknown state with 400', async () => {
    expect((await list(send('GET', undefined, '?state=done'), none)).status).toBe(400)
    expect(svc.list).not.toHaveBeenCalled()
  })
})

describe('POST /api/workspace/notes', () => {
  it('creates and answers 201', async () => {
    const res = await create(send('POST', { content: 'gọi khách', tags: ['tiền'] }), none)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ data: NOTE })
    expect(svc.create).toHaveBeenCalledWith({ htxCode: 'TC', userId: 'u1', role: 'manager' }, { content: 'gọi khách', tags: ['tiền'] })
  })

  it.each([
    ['no content', {}],
    ['a content that is not text', { content: 5 }],
    ['tags that are not a list', { content: 'a', tags: 'x' }],
    ['an owner in the body', { content: 'a', htx_code: 'OTHER' }],
    ['a state in the body', { content: 'a', triage_state: 'converted' }],
  ])('refuses %s with 400', async (_label, body) => {
    expect((await create(send('POST', body), none)).status).toBe(400)
    expect(svc.create).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON with 400', async () => {
    expect((await create(new Request('http://web/x', { method: 'POST', body: 'nope' }), none)).status).toBe(400)
  })
})

describe('PATCH /api/workspace/notes/[id]', () => {
  it('passes the content, tags and state', async () => {
    const res = await patch(send('PATCH', { content: 'sửa', tags: ['a'], state: 'triaged' }), ctx)
    expect(res.status).toBe(200)
    expect(svc.update).toHaveBeenCalledWith({ htxCode: 'TC', userId: 'u1', role: 'manager' }, ID, { content: 'sửa', tags: ['a'], state: 'triaged' })
  })

  it('answers 422 when the service refuses converted', async () => {
    svc.update.mockRejectedValue(new UnprocessableError('NOTE_STATE_NOT_SETTABLE', 'no'))
    const res = await patch(send('PATCH', { state: 'converted' }), ctx)
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('NOTE_STATE_NOT_SETTABLE')
  })

  it('answers 404 for a note that is not the caller\'s', async () => {
    svc.update.mockRejectedValue(new NotFoundError('Không tìm thấy ghi chú.'))
    expect((await patch(send('PATCH', { content: 'a' }), ctx)).status).toBe(404)
  })

  it('answers 404 for a malformed id, before the service', async () => {
    expect((await patch(send('PATCH', { content: 'a' }), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(404)
    expect(svc.update).not.toHaveBeenCalled()
  })

  it('refuses an owner or an unknown field in the body with 400', async () => {
    expect((await patch(send('PATCH', { content: 'a', owner_user_id: 'u2' }), ctx)).status).toBe(400)
    expect(svc.update).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/workspace/notes/[id]', () => {
  it('archives and returns the note', async () => {
    const res = await archive(send('DELETE'), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).data.triageState).toBe('archived')
    expect(svc.archive).toHaveBeenCalledWith({ htxCode: 'TC', userId: 'u1', role: 'manager' }, ID)
  })

  it('answers 404 for a note that is not the caller\'s and 404 for a malformed id', async () => {
    svc.archive.mockRejectedValue(new NotFoundError('Không tìm thấy ghi chú.'))
    expect((await archive(send('DELETE'), ctx)).status).toBe(404)
    expect((await archive(send('DELETE'), { params: Promise.resolve({ id: '1' }) })).status).toBe(404)
  })
})

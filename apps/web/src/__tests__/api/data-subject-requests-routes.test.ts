/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { ConflictError, NotFoundError, PolicyCheckUnavailableError } from '@/domain/errors'
import * as collection from '@/app/api/data-subject-requests/route'
import * as verifyRoute from '@/app/api/data-subject-requests/[id]/verify/route'
import * as decisionRoute from '@/app/api/data-subject-requests/[id]/decision/route'

const mockRepo = { record: jest.fn(), list: jest.fn(), verify: jest.fn(), decide: jest.fn() }
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))
jest.mock('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository', () => ({
  PrismaDataSubjectRequestRepository: class {
    record = (...a: unknown[]) => mockRepo.record(...a)
    list = (...a: unknown[]) => mockRepo.list(...a)
    verify = (...a: unknown[]) => mockRepo.verify(...a)
    decide = (...a: unknown[]) => mockRepo.decide(...a)
  },
}))

const signIn = (role: string, htx = 'htx-tc') => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: htx })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const json = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
const post = (body: unknown) => collection.POST(new Request('http://x/api/data-subject-requests', json(body)), {})
const get = (query = '') => collection.GET(new Request(`http://x/api/data-subject-requests${query}`), {})
const verify = (id: string, body: unknown) => verifyRoute.POST(new Request(`http://x/api/data-subject-requests/${id}/verify`, json(body)), ctx(id))
const decide = (id: string, body: unknown) => decisionRoute.POST(new Request(`http://x/api/data-subject-requests/${id}/decision`, json(body)), ctx(id))
const calls = () => [post({}), get(), verify('r1', {}), decide('r1', {})]

const validNew = { kind: 'access', subject_type: 'household', subject_id: 'hh-1', received_via: 'in_person' }
const record = { id: 'r1', kind: 'access', subject_type: 'household', subject_id: 'hh-1', received_via: 'in_person', status: 'received' }
const before = process.env.DXOS_DATA_LIFECYCLE

beforeEach(() => {
  jest.resetAllMocks()
  process.env.DXOS_DATA_LIFECYCLE = '1'
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_DATA_LIFECYCLE; else process.env.DXOS_DATA_LIFECYCLE = before })

describe('with the switch off, all four routes answer 404 to everyone, before the session', () => {
  it.each(['unset', '0', 'false', ''])('switch %p', async (value) => {
    if (value === 'unset') delete process.env.DXOS_DATA_LIFECYCLE
    else process.env.DXOS_DATA_LIFECYCLE = value
    signIn('manager')
    for (const res of await Promise.all(calls())) expect(res.status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(Object.values(mockRepo).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })
})

describe('only a manager may use any route, and the role is checked before the body', () => {
  it.each(['officer', 'accountant', 'farmer'])('%s gets 403 on all four, even with a bad body', async (role) => {
    signIn(role)
    for (const res of await Promise.all(calls())) expect(res.status).toBe(403)
    expect(Object.values(mockRepo).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })
})

describe('POST /api/data-subject-requests', () => {
  it('records a request for the session cooperative and answers 201', async () => {
    signIn('manager')
    mockRepo.record.mockResolvedValue(record)
    const res = await post(validNew)
    expect(res.status).toBe(201)
    expect((await res.json()).data).toEqual(record)
    expect(mockRepo.record).toHaveBeenCalledWith({
      htxId: 'htx-tc', htxCode: 'TC', kind: 'access', subjectType: 'household', subjectId: 'hh-1', receivedVia: 'in_person', requestedBy: 'manager-1',
    })
  })

  it.each([
    ['an unknown field (the cooperative never comes from the body)', { ...validNew, htx_profile_id: 'htx-other' }],
    ['free text', { ...validNew, note: 'x' }],
    ['a kind outside the list', { ...validNew, kind: 'erase' }],
    ['a subject type outside the list', { ...validNew, subject_type: 'farm' }],
    ['a channel outside the list', { ...validNew, received_via: 'fax' }],
    ['an empty subject id', { ...validNew, subject_id: '' }],
    ['no body', {}],
  ])('refuses %s with 400', async (_n, body) => {
    signIn('manager')
    expect((await post(body)).status).toBe(400)
    expect(mockRepo.record).not.toHaveBeenCalled()
  })

  it('a subject of another cooperative is 404 and a duplicate open request is 409', async () => {
    signIn('manager')
    mockRepo.record.mockRejectedValueOnce(new NotFoundError())
    expect((await post(validNew)).status).toBe(404)
    mockRepo.record.mockRejectedValueOnce(new ConflictError('DSR_DUPLICATE_OPEN', 'đã có'))
    const res = await post(validNew)
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('DSR_DUPLICATE_OPEN')
  })
})

describe('GET /api/data-subject-requests', () => {
  it('lists for the session cooperative with the default page of 50', async () => {
    signIn('manager')
    mockRepo.list.mockResolvedValue({ items: [record], next_cursor: null })
    const res = await get()
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ items: [record], next_cursor: null })
    expect(mockRepo.list).toHaveBeenCalledWith({ htxId: 'htx-tc', status: undefined, kind: undefined, limit: 50, cursor: null })
  })
  it('passes the filters and the cursor', async () => {
    signIn('manager')
    mockRepo.list.mockResolvedValue({ items: [], next_cursor: null })
    await get('?status=on_hold&kind=delete&limit=10&cursor=r9')
    expect(mockRepo.list).toHaveBeenCalledWith({ htxId: 'htx-tc', status: 'on_hold', kind: 'delete', limit: 10, cursor: 'r9' })
  })
  it.each(['?status=open', '?kind=erase', '?limit=51', '?limit=0', '?limit=abc'])('refuses %s with 400', async (query) => {
    signIn('manager')
    expect((await get(query)).status).toBe(400)
    expect(mockRepo.list).not.toHaveBeenCalled()
  })
})

describe('POST /api/data-subject-requests/[id]/verify', () => {
  it('verifies with the identity check and names the manager', async () => {
    signIn('manager')
    mockRepo.verify.mockResolvedValue({ ...record, status: 'verified' })
    const res = await verify('r1', { identity_check: 'known_in_person' })
    expect(res.status).toBe(200)
    expect(mockRepo.verify).toHaveBeenCalledWith({ htxId: 'htx-tc', id: 'r1', identityCheck: 'known_in_person', verifiedBy: 'manager-1' })
  })
  it.each([[{}], [{ identity_check: 'guessed' }], [{ identity_check: 'account_login', note: 'x' }]])('refuses the body %j with 400', async (body) => {
    signIn('manager')
    expect((await verify('r1', body)).status).toBe(400)
    expect(mockRepo.verify).not.toHaveBeenCalled()
  })
  it('answers 404 and 409 as the repository says', async () => {
    signIn('manager')
    mockRepo.verify.mockRejectedValueOnce(new NotFoundError())
    expect((await verify('r1', { identity_check: 'account_login' })).status).toBe(404)
    mockRepo.verify.mockRejectedValueOnce(new ConflictError('DSR_STATE_CONFLICT', 'x'))
    expect((await verify('r1', { identity_check: 'account_login' })).status).toBe(409)
  })
})

describe('POST /api/data-subject-requests/[id]/decision', () => {
  it('fulfils and refuses through the repository', async () => {
    signIn('manager')
    mockRepo.decide.mockResolvedValue({ request: { ...record, status: 'fulfilled' }, onHold: false })
    const ok = await decide('r1', { outcome: 'fulfilled' })
    expect(ok.status).toBe(200)
    expect((await ok.json()).data.status).toBe('fulfilled')
    expect(mockRepo.decide).toHaveBeenCalledWith({ htxId: 'htx-tc', id: 'r1', outcome: 'fulfilled', refusalReason: undefined, decidedBy: 'manager-1' })
    await decide('r1', { outcome: 'refused', refusal_reason: 'duplicate_request' })
    expect(mockRepo.decide).toHaveBeenLastCalledWith({ htxId: 'htx-tc', id: 'r1', outcome: 'refused', refusalReason: 'duplicate_request', decidedBy: 'manager-1' })
  })

  it.each([
    [{}], [{ outcome: 'maybe' }], [{ outcome: 'refused', refusal_reason: 'because' }], [{ outcome: 'fulfilled', note: 'x' }],
  ])('refuses the body %j with 400', async (body) => {
    signIn('manager')
    expect((await decide('r1', body)).status).toBe(400)
    expect(mockRepo.decide).not.toHaveBeenCalled()
  })

  it('a request under a legal hold is 409 with a plain sentence and no id anywhere in the body', async () => {
    signIn('manager')
    mockRepo.decide.mockResolvedValue({ request: { ...record, status: 'on_hold' }, onHold: true })
    const res = await decide('r1', { outcome: 'fulfilled' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('DSR_ON_HOLD')
    expect(body.error.message).toMatch(/phong tỏa pháp lý/)
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message'])
    expect(JSON.stringify(body)).not.toMatch(/h1|hold_id|legal_hold_id|r1/)
  })

  it('a hold that cannot be read is 503', async () => {
    signIn('manager')
    mockRepo.decide.mockRejectedValue(new PolicyCheckUnavailableError())
    expect((await decide('r1', { outcome: 'fulfilled' })).status).toBe(503)
  })

  it('answers 404 and 409 as the repository says', async () => {
    signIn('manager')
    mockRepo.decide.mockRejectedValueOnce(new NotFoundError())
    expect((await decide('r1', { outcome: 'fulfilled' })).status).toBe(404)
    mockRepo.decide.mockRejectedValueOnce(new ConflictError('DSR_STATE_CONFLICT', 'x'))
    expect((await decide('r1', { outcome: 'fulfilled' })).status).toBe(409)
  })
})

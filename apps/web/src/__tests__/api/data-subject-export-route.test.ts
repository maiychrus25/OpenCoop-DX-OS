/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { NotFoundError, UnprocessableError } from '@/domain/errors'
import * as exportRoute from '@/app/api/data-subject-requests/[id]/export/route'

const mockFind = jest.fn()
const mockLoad = jest.fn()
const mockAudit = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))
jest.mock('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository', () => ({
  PrismaDataSubjectRequestRepository: class { find = (...a: unknown[]) => mockFind(...a) },
}))
jest.mock('@/infrastructure/db/governance/PrismaSubjectExportSource', () => ({
  PrismaSubjectExportSource: class { loadHousehold = (...a: unknown[]) => mockLoad(...a) },
}))
jest.mock('@/infrastructure/db/governance/PrismaSubjectExportAudit', () => ({
  PrismaSubjectExportAudit: class { record = (...a: unknown[]) => mockAudit(...a) },
}))

const signIn = (role: string, htx = 'htx-tc') => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: htx })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const call = (id = 'r1', body: unknown = {}) => exportRoute.POST(new Request(`http://x/api/data-subject-requests/${id}/export`, { method: 'POST', body: JSON.stringify(body) }), ctx(id))
const req = (over: Record<string, unknown> = {}) => ({ id: 'r1', kind: 'access', subject_type: 'household', subject_id: 'hh-1', status: 'verified', ...over })
const before = process.env.DXOS_DATA_LIFECYCLE
const nothingRead = () => expect([mockFind, mockLoad, mockAudit].every((fn) => fn.mock.calls.length === 0)).toBe(true)

beforeEach(() => {
  jest.resetAllMocks()
  process.env.DXOS_DATA_LIFECYCLE = '1'
  signIn('manager')
  mockFind.mockResolvedValue(req())
  mockLoad.mockResolvedValue([{ id: 'hh-1', htxProfileId: 'htx-tc', dataset: 'household', phone: '0900000001', fields: { name: 'Zz Name' } }])
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_DATA_LIFECYCLE; else process.env.DXOS_DATA_LIFECYCLE = before })

describe('the switch and the role', () => {
  it.each(['unset', '0', 'false', ''])('switch %p answers 404 before the session', async (value) => {
    if (value === 'unset') delete process.env.DXOS_DATA_LIFECYCLE
    else process.env.DXOS_DATA_LIFECYCLE = value
    expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    nothingRead()
  })

  it.each(['officer', 'accountant', 'farmer'])('%s gets 403 with the body not parsed and nothing loaded', async (role) => {
    signIn(role)
    const res = await exportRoute.POST({ json: () => { throw new Error('body parsed') } } as unknown as Request, ctx('r1'))
    expect(res.status).toBe(403)
    nothingRead()
  })
})

describe('the request', () => {
  it('an unknown id and another cooperative give the same 404', async () => {
    mockFind.mockRejectedValue(new NotFoundError())
    const a = await call('nope')
    const b = await call('r1')
    expect([a.status, b.status]).toEqual([404, 404])
    expect(await a.json()).toEqual(await b.json())
    expect(mockFind).toHaveBeenCalledWith({ htxId: 'htx-tc', id: 'nope' })
    expect(mockLoad).not.toHaveBeenCalled()
    expect(mockAudit).not.toHaveBeenCalled()
  })

  it.each(['rectify', 'delete'])('kind %s is 409 DSR_STATE_CONFLICT, audited as refused, nothing loaded', async (kind) => {
    mockFind.mockResolvedValue(req({ kind }))
    const res = await call()
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('DSR_STATE_CONFLICT')
    expect(mockLoad).not.toHaveBeenCalled()
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'refused', code: 'DSR_STATE_CONFLICT', requestId: 'r1', actorId: 'manager-1' }))
  })

  it.each(['received', 'on_hold', 'fulfilled', 'refused'])('status %s is 409 DSR_STATE_CONFLICT', async (status) => {
    mockFind.mockResolvedValue(req({ status }))
    const res = await call()
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('DSR_STATE_CONFLICT')
    expect(mockLoad).not.toHaveBeenCalled()
    expect(mockAudit).toHaveBeenCalledTimes(1)
  })

  it.each(['member_user', 'chat_customer'])('subject type %s is 422 EXPORT_SUBJECT_UNSUPPORTED', async (subject_type) => {
    mockFind.mockResolvedValue(req({ subject_type }))
    const res = await call()
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('EXPORT_SUBJECT_UNSUPPORTED')
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it.each([{ x: 1 }, { htx_profile_id: 'htx-other' }, []])('a body %j is 400, nothing is read', async (body) => {
    expect((await call('r1', body)).status).toBe(400)
    nothingRead()
  })
})

describe('the export', () => {
  it('answers 200 with the manifest, the withheld counts and no value of a confidential record', async () => {
    mockLoad.mockResolvedValue([
      { id: 'hh-1', htxProfileId: 'htx-tc', dataset: 'household', phone: '0900000001', fields: { name: 'Zz Name' } },
      { id: 't1', htxProfileId: 'htx-tc', dataset: 'leaf_ticket', fields: { void_reason: 'Zz Note' } },
    ])
    const res = await call()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.request_id).toBe('r1')
    expect(body.data.manifest.files).toEqual([])
    expect(body.data.manifest.excludedCount).toBe(2)
    expect(body.data.withheld).toEqual([{ dataset: 'household', level: 'CONFIDENTIAL', count: 1 }, { dataset: 'leaf_ticket', level: 'CONFIDENTIAL', count: 1 }])
    expect(body.data.artifacts).toEqual({})
    expect(JSON.stringify(body)).not.toMatch(/0900000001|Zz Name|Zz Note/)
    expect(mockLoad).toHaveBeenCalledWith({ htxId: 'htx-tc', subjectId: 'hh-1' })
    expect(mockAudit).toHaveBeenCalledTimes(1)
    const event = mockAudit.mock.calls[0][0]
    expect(event).toMatchObject({ outcome: 'exported', code: null, requestId: 'r1', actorId: 'manager-1', htxId: 'htx-tc' })
    expect(JSON.stringify(event)).not.toMatch(/0900000001|Zz Name|Zz Note/)
  })

  it('a legal hold does not matter: the route never reads one, only the request status decides', async () => {
    expect((await call()).status).toBe(200)
  })

  it('too many rows is 422 EXPORT_TOO_LARGE and nothing is exported', async () => {
    mockLoad.mockRejectedValue(new UnprocessableError('EXPORT_TOO_LARGE', 'x'))
    const res = await call()
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('EXPORT_TOO_LARGE')
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'refused', code: 'EXPORT_TOO_LARGE' }))
  })

  it('a record of another cooperative fails the check: 500 with nothing sent', async () => {
    mockLoad.mockResolvedValue([{ id: 'x', htxProfileId: 'htx-other', dataset: 'household', phone: '0900000001' }])
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('0900000001')
    expect(mockAudit).not.toHaveBeenCalled()
  })

  it('an export whose audit record cannot be written is not returned', async () => {
    mockAudit.mockRejectedValue(new Error('audit down'))
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('manifest')
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import * as state from '@/app/api/assessments/hpdi-mini/route'
import * as response from '@/app/api/assessments/hpdi-mini/[id]/response/route'
import * as submit from '@/app/api/assessments/hpdi-mini/[id]/submit/route'
import * as exportRoute from '@/app/api/assessments/hpdi-mini/snapshots/[id]/export.csv/route'

const repo = {
  findCollecting: jest.fn(),
  startCollecting: jest.fn(),
  putResponse: jest.fn(),
  publish: jest.fn(),
  latestSnapshot: jest.fn(),
  snapshotById: jest.fn(),
}
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository', () => ({ PrismaHpdiMiniAssessmentRepository: jest.fn(() => repo) }))

const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc' })
const req = (method: string, body?: unknown) => new Request('http://x/api/assessments/hpdi-mini', { method, body: body === undefined ? undefined : JSON.stringify(body) })
const ctx = { params: Promise.resolve({ id: 'a1' }) }
const call = {
  get: () => state.GET(req('GET'), {}),
  start: (body: unknown = {}) => state.POST(req('POST', body), {}),
  put: (body: unknown) => response.PUT(req('PUT', body), ctx),
  submit: (body: unknown) => submit.POST(req('POST', body), ctx),
  export: () => exportRoute.GET(req('GET'), ctx),
}
const before = process.env.DXOS_HPDI_ASSESSMENT
const noRepoCalls = () => Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())

beforeEach(() => {
  jest.clearAllMocks()
  Object.values(repo).forEach((fn) => fn.mockReset())
  process.env.DXOS_HPDI_ASSESSMENT = '1'
  repo.findCollecting.mockResolvedValue(null)
  repo.latestSnapshot.mockResolvedValue(null)
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_HPDI_ASSESSMENT; else process.env.DXOS_HPDI_ASSESSMENT = before })

it('flag off: every route 404 before auth', async () => {
  for (const value of ['unset', '0', '']) {
    if (value === 'unset') delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = value
    signIn('manager')
    const valid = { P: 10, D: 10, I: 10 }
    const statuses = (await Promise.all([call.get(), call.start(), call.put(valid), call.submit({ ...valid, rowVersion: 1 }), call.export()])).map((r) => r.status)
    expect(statuses).toEqual([404, 404, 404, 404, 404])
  }
  expect(requireTenant).not.toHaveBeenCalled()
  noRepoCalls()
})

it('farmer 403 on GET; officer 403 on POST, submit, export', async () => {
  signIn('farmer')
  expect((await call.get()).status).toBe(403)
  expect((await call.put({ P: 10, D: 10, I: 10 })).status).toBe(403)
  signIn('officer')
  expect((await call.start()).status).toBe(403)
  expect((await call.submit({ P: 10, D: 10, I: 10, rowVersion: 1 })).status).toBe(403)
  expect((await call.export()).status).toBe(403)
  noRepoCalls()
})

it('tenant comes from the session (repo called with tenant.htxProfileId even when the body carries another)', async () => {
  signIn('manager')
  repo.startCollecting.mockResolvedValue({ id: 'a1', rowVersion: 1 })
  repo.putResponse.mockResolvedValue({ rowVersion: 2 })
  expect((await call.start({ htxProfileId: 'other' })).status).toBe(400) // strict body: no tenant field is accepted at all
  expect((await call.start({})).status).toBe(201)
  expect(repo.startCollecting).toHaveBeenCalledWith('htx-tc', 'manager-1')
  expect((await call.put({ P: 10, D: 10, I: 10, htxProfileId: 'other' })).status).toBe(400)
  const ok = await call.put({ P: 10, D: 10, I: 10 })
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ data: { rowVersion: 2 } })
  expect(repo.putResponse.mock.calls[0][0]).toBe('htx-tc')
})

it.each([15, '10', null, undefined])('invalid answer %p -> 400', async (bad) => {
  signIn('manager')
  expect((await call.put({ P: bad, D: 10, I: 10 })).status).toBe(400)
  expect((await call.submit({ P: bad, D: 10, I: 10, rowVersion: 1 })).status).toBe(400)
  expect(repo.putResponse).not.toHaveBeenCalled()
  expect(repo.publish).not.toHaveBeenCalled()
})

it('missing axis or extra key -> 400', async () => {
  signIn('manager')
  expect((await call.put({ P: 10, D: 10 })).status).toBe(400)
  expect((await call.put({ P: 10, D: 10, I: 10, extra: 1 })).status).toBe(400)
  expect((await call.submit({ P: 10, D: 10, I: 10 })).status).toBe(400)
  expect((await call.submit({ P: 10, D: 10, I: 10, rowVersion: 1, extra: 1 })).status).toBe(400)
})

it('submit with stale rowVersion -> 409 STALE_ROW_VERSION; closed -> 409 ASSESSMENT_CLOSED; foreign -> 404', async () => {
  signIn('manager')
  repo.publish.mockResolvedValueOnce('stale_row_version').mockResolvedValueOnce('closed').mockResolvedValueOnce('not_found')
  const body = { P: 10, D: 10, I: 10, rowVersion: 1 }
  const stale = await call.submit(body)
  expect(stale.status).toBe(409)
  expect((await stale.json()).error.code).toBe('STALE_ROW_VERSION')
  const closed = await call.submit(body)
  expect(closed.status).toBe(409)
  expect((await closed.json()).error.code).toBe('ASSESSMENT_CLOSED')
  expect((await call.submit(body)).status).toBe(404)
})

it('submit while no response is stored -> 409 ASSESSMENT_NO_RESPONSE and nothing is published', async () => {
  signIn('manager')
  repo.findCollecting.mockResolvedValue({ id: 'a1', htxProfileId: 'htx-tc', status: 'collecting', rowVersion: 1, createdBy: 'm', createdAt: new Date(), updatedAt: new Date(), publishedAt: null, responses: {} })
  const res = await call.submit({ P: 10, D: 10, I: 10, rowVersion: 1 })
  expect(res.status).toBe(409)
  expect((await res.json()).error.code).toBe('ASSESSMENT_NO_RESPONSE')
  expect(repo.publish).not.toHaveBeenCalled()
})

it('a second start answers 409 ASSESSMENT_COLLECTING', async () => {
  signIn('manager')
  const { ConflictError } = jest.requireActual('@/domain/errors')
  repo.startCollecting.mockRejectedValue(new ConflictError('ASSESSMENT_COLLECTING', 'x'))
  const res = await call.start()
  expect(res.status).toBe(409)
  expect((await res.json()).error.code).toBe('ASSESSMENT_COLLECTING')
})

it('officer GET has no responses or disagreement', async () => {
  signIn('officer')
  repo.findCollecting.mockResolvedValue({
    id: 'a1', htxProfileId: 'htx-tc', status: 'collecting', rowVersion: 2, createdBy: 'm', createdAt: new Date(), updatedAt: new Date(), publishedAt: null,
    responses: { m: { userId: 'm', role: 'manager', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-03T00:00:00.000Z' } },
  })
  const body = await (await call.get()).json()
  expect(body.data.draft).not.toHaveProperty('responses')
  expect(body.data.draft).not.toHaveProperty('disagreement')
  expect(body.data).toMatchObject({ role: 'officer', canStart: false, canSubmit: false, canExport: false })
})

it('export: manager gets a BOM CSV with a dated name; a foreign or missing snapshot is 404', async () => {
  signIn('manager')
  repo.snapshotById.mockResolvedValueOnce(null)
  expect((await call.export()).status).toBe(404)
  expect(repo.snapshotById).toHaveBeenCalledWith('htx-tc', 'a1')
  repo.snapshotById.mockResolvedValueOnce({
    id: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', pTenths: 0, dTenths: 0, iTenths: 0, hTenths: 1000, level: 1, responses: {}, respondentCount: 0,
    dataStatus: 'synthetic', assessedAt: new Date('2026-12-04T03:00:00Z'),
  })
  const res = await call.export()
  expect(res.status).toBe(200)
  expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
  expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="hpdi-mini-2026-12-04.csv"')
  expect(Array.from(new Uint8Array(await res.arrayBuffer()).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
})

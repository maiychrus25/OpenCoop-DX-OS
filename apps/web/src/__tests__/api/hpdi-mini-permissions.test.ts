/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP03-05 permission matrix: four roles by five routes, plus the switch off. Every cell asserts the exact status and error code.

import { auth } from '@/auth'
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

const SESSION_HTX = 'htx-session'
const FOREIGN_HTX = 'htx-foreign'
const ROLES = ['manager', 'officer', 'accountant', 'farmer'] as const
type Role = (typeof ROLES)[number]
type Route = 'get' | 'start' | 'put' | 'submit' | 'export'
const ROUTES: Route[] = ['get', 'start', 'put', 'submit', 'export']

// The address carries another cooperative on purpose; nothing may take it.
const url = `http://x/api/assessments/hpdi-mini?htxProfileId=${FOREIGN_HTX}`
const req = (method: string, body?: unknown) => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const ctx = { params: Promise.resolve({ id: 'a1' }) }
const answers = { P: 10, D: 10, I: 10 }
const call: Record<Route, () => Promise<Response>> = {
  get: () => state.GET(req('GET'), {}),
  start: () => state.POST(req('POST', {}), {}),
  put: () => response.PUT(req('PUT', answers), ctx),
  submit: () => submit.POST(req('POST', { ...answers, rowVersion: 2 }), ctx),
  export: () => exportRoute.GET(req('GET'), ctx),
}

const snapshotRow = {
  id: 's1', htxProfileId: SESSION_HTX, assessmentId: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false,
  pTenths: 100, dTenths: 100, iTenths: 100, hTenths: 700, level: 2, answers, responses: {}, respondentCount: 0, inputHash: 'a'.repeat(64), dataStatus: 'synthetic',
  assessedAt: new Date(), publishedBy: 'u', supersedesId: null, createdAt: new Date(),
}

// status and error code of every cell; an allowed cell has code null
const MATRIX: Record<Role, Record<Route, [number, string | null]>> = {
  manager: { get: [200, null], start: [201, null], put: [200, null], submit: [201, null], export: [200, null] },
  officer: { get: [200, null], start: [403, 'FORBIDDEN'], put: [200, null], submit: [403, 'FORBIDDEN'], export: [403, 'FORBIDDEN'] },
  accountant: { get: [200, null], start: [403, 'FORBIDDEN'], put: [200, null], submit: [403, 'FORBIDDEN'], export: [403, 'FORBIDDEN'] },
  farmer: { get: [403, 'FORBIDDEN'], start: [403, 'FORBIDDEN'], put: [403, 'FORBIDDEN'], submit: [403, 'FORBIDDEN'], export: [403, 'FORBIDDEN'] },
}

const before = process.env.DXOS_HPDI_ASSESSMENT
const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: SESSION_HTX })
const noRepoCalls = () => Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())

beforeEach(() => {
  jest.clearAllMocks()
  Object.values(repo).forEach((fn) => fn.mockReset())
  process.env.DXOS_HPDI_ASSESSMENT = '1'
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_HPDI_ASSESSMENT; else process.env.DXOS_HPDI_ASSESSMENT = before })

// The cooperative the use case received, per route, read from the repository call.
const cooperativeSeen: Record<Route, () => unknown> = {
  get: () => repo.findCollecting.mock.calls[0]?.[0],
  start: () => repo.startCollecting.mock.calls[0]?.[0],
  put: () => repo.putResponse.mock.calls[0]?.[0],
  submit: () => repo.publish.mock.calls[0]?.[0],
  export: () => repo.snapshotById.mock.calls[0]?.[0],
}

describe('HPDI-Mini role by route matrix (switch on)', () => {
  beforeEach(() => {
    repo.findCollecting.mockResolvedValue(null)
    repo.latestSnapshot.mockResolvedValue(null)
    repo.startCollecting.mockResolvedValue({ id: 'a1', rowVersion: 1 })
    repo.putResponse.mockResolvedValue({ rowVersion: 2 })
    repo.publish.mockResolvedValue(snapshotRow)
    repo.snapshotById.mockResolvedValue(snapshotRow)
  })

  // Turns red if any route's requireRole list changes, or an error stops carrying its code; an allowed cell also turns red if the cooperative is taken from the address or body instead of the session.
  describe.each(ROLES)('%s', (role) => {
    it.each(ROUTES)('%s', async (route) => {
      const [status, code] = MATRIX[role][route]
      signIn(role)
      const res = await call[route]()
      expect(res.status).toBe(status)
      if (code === null) {
        expect(cooperativeSeen[route]()).toBe(SESSION_HTX)
        expect(JSON.stringify(Object.values(repo).flatMap((fn) => fn.mock.calls))).not.toContain(FOREIGN_HTX)
      } else {
        expect((await res.json()).error.code).toBe(code)
        noRepoCalls()
      }
    })
  })
})

describe('HPDI-Mini switch off', () => {
  beforeEach(() => {
    repo.findCollecting.mockResolvedValue(null)
    repo.latestSnapshot.mockResolvedValue(null)
    repo.startCollecting.mockResolvedValue({ id: 'a1', rowVersion: 1 })
    repo.putResponse.mockResolvedValue({ rowVersion: 2 })
    repo.publish.mockResolvedValue(snapshotRow)
    repo.snapshotById.mockResolvedValue(snapshotRow)
  })

  // Turns red if any route reads the session before the switch, or answers anything but the same 404.
  it.each([['unset', undefined], ['0', '0'], ['empty', ''], ['false', 'false']])('switch %s: every role, every route 404 NOT_FOUND, session never read', async (_name, value) => {
    if (value === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = value
    for (const role of ROLES) {
      signIn(role)
      for (const route of ROUTES) {
        const res = await call[route]()
        expect(res.status).toBe(404)
        expect((await res.json()).error.code).toBe('NOT_FOUND')
      }
    }
    expect(requireTenant).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
    noRepoCalls()
  })
})

// Older matrix, kept as written on the core branch: status only, with a collecting round and a latest snapshot in the store.
const olderSnapshotRow = {
  id: 's1', htxProfileId: 'htx-tc', assessmentId: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false,
  pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, answers: { P: 20, D: 10, I: 10 }, responses: {}, respondentCount: 0, inputHash: 'a'.repeat(64),
  dataStatus: 'synthetic', assessedAt: new Date(), publishedBy: 'm', supersedesId: null, createdAt: new Date(),
}
const olderCollecting = {
  id: 'a1', htxProfileId: 'htx-tc', status: 'collecting', rowVersion: 1, createdBy: 'm', createdAt: new Date(), updatedAt: new Date(), publishedAt: null,
  responses: { m: { userId: 'm', role: 'manager', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-03T00:00:00.000Z' } },
}
const OLDER_ANSWERS = { P: 10, D: 10, I: 10 }
const olderReq = (method: string, body?: unknown) => new Request('http://x/api/assessments/hpdi-mini', { method, body: body === undefined ? undefined : JSON.stringify(body) })
const OLDER_ROUTES: Record<string, () => Promise<Response>> = {
  'GET state': () => state.GET(olderReq('GET'), {}),
  'POST start': () => state.POST(olderReq('POST', {}), {}),
  'PUT response': () => response.PUT(olderReq('PUT', OLDER_ANSWERS), ctx),
  'POST submit': () => submit.POST(olderReq('POST', { ...OLDER_ANSWERS, rowVersion: 1 }), ctx),
  'GET export': () => exportRoute.GET(olderReq('GET'), ctx),
}
// Expected status per route for each role (the success status, or 403).
const OLDER_MATRIX: Record<string, Record<string, number>> = {
  manager: { 'GET state': 200, 'POST start': 201, 'PUT response': 200, 'POST submit': 201, 'GET export': 200 },
  officer: { 'GET state': 200, 'POST start': 403, 'PUT response': 200, 'POST submit': 403, 'GET export': 403 },
  accountant: { 'GET state': 200, 'POST start': 403, 'PUT response': 200, 'POST submit': 403, 'GET export': 403 },
  farmer: { 'GET state': 403, 'POST start': 403, 'PUT response': 403, 'POST submit': 403, 'GET export': 403 },
}
const olderSignIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc' })

describe('HPDI-Mini older matrix (status only, collecting round in the store)', () => {
  beforeEach(() => {
    repo.findCollecting.mockResolvedValue(olderCollecting)
    repo.latestSnapshot.mockResolvedValue(olderSnapshotRow)
    repo.startCollecting.mockResolvedValue({ id: 'a1', rowVersion: 1 })
    repo.putResponse.mockResolvedValue({ rowVersion: 2 })
    repo.publish.mockResolvedValue(olderSnapshotRow)
    repo.snapshotById.mockResolvedValue(olderSnapshotRow)
  })

  const cases = Object.entries(OLDER_MATRIX).flatMap(([role, routes]) => Object.entries(routes).map(([route, status]) => [role, route, status] as const))
  it.each(cases)('%s on %s -> %i', async (role, route, status) => {
    olderSignIn(role)
    expect((await OLDER_ROUTES[route]()).status).toBe(status)
  })

  it('a refused role never reaches the repository', async () => {
    for (const [role, routes] of Object.entries(OLDER_MATRIX)) {
      for (const [route, status] of Object.entries(routes)) {
        if (status !== 403) continue
        olderSignIn(role)
        await OLDER_ROUTES[route]()
      }
    }
    Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())
  })

  it('with the switch off every role gets 404 on every route', async () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    for (const role of Object.keys(OLDER_MATRIX)) {
      olderSignIn(role)
      for (const route of Object.keys(OLDER_ROUTES)) expect((await OLDER_ROUTES[route]()).status).toBe(404)
    }
    Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())
  })
})

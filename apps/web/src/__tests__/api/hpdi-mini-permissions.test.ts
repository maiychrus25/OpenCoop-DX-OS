/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import * as state from '@/app/api/assessments/hpdi-mini/route'
import * as response from '@/app/api/assessments/hpdi-mini/[id]/response/route'
import * as submit from '@/app/api/assessments/hpdi-mini/[id]/submit/route'
import * as exportRoute from '@/app/api/assessments/hpdi-mini/snapshots/[id]/export.csv/route'

// The real requireRole and the real error handler; only the session and the repository are replaced.
const snapshotRow = {
  id: 's1', htxProfileId: 'htx-tc', assessmentId: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false,
  pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, answers: { P: 20, D: 10, I: 10 }, responses: {}, respondentCount: 0, inputHash: 'a'.repeat(64),
  dataStatus: 'synthetic', assessedAt: new Date(), publishedBy: 'm', supersedesId: null, createdAt: new Date(),
}
const collecting = {
  id: 'a1', htxProfileId: 'htx-tc', status: 'collecting', rowVersion: 1, createdBy: 'm', createdAt: new Date(), updatedAt: new Date(), publishedAt: null,
  responses: { m: { userId: 'm', role: 'manager', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-03T00:00:00.000Z' } },
}
const repo = {
  findCollecting: jest.fn(), startCollecting: jest.fn(), putResponse: jest.fn(), publish: jest.fn(), latestSnapshot: jest.fn(), snapshotById: jest.fn(),
}
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository', () => ({ PrismaHpdiMiniAssessmentRepository: jest.fn(() => repo) }))

const ANSWERS = { P: 10, D: 10, I: 10 }
const req = (method: string, body?: unknown) => new Request('http://x/api/assessments/hpdi-mini', { method, body: body === undefined ? undefined : JSON.stringify(body) })
const ctx = { params: Promise.resolve({ id: 'a1' }) }
const ROUTES: Record<string, () => Promise<Response>> = {
  'GET state': () => state.GET(req('GET'), {}),
  'POST start': () => state.POST(req('POST', {}), {}),
  'PUT response': () => response.PUT(req('PUT', ANSWERS), ctx),
  'POST submit': () => submit.POST(req('POST', { ...ANSWERS, rowVersion: 1 }), ctx),
  'GET export': () => exportRoute.GET(req('GET'), ctx),
}
// Expected status per route for each role (the success status, or 403).
const MATRIX: Record<string, Record<string, number>> = {
  manager: { 'GET state': 200, 'POST start': 201, 'PUT response': 200, 'POST submit': 201, 'GET export': 200 },
  officer: { 'GET state': 200, 'POST start': 403, 'PUT response': 200, 'POST submit': 403, 'GET export': 403 },
  accountant: { 'GET state': 200, 'POST start': 403, 'PUT response': 200, 'POST submit': 403, 'GET export': 403 },
  farmer: { 'GET state': 403, 'POST start': 403, 'PUT response': 403, 'POST submit': 403, 'GET export': 403 },
}
const before = process.env.DXOS_HPDI_ASSESSMENT
const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc' })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_HPDI_ASSESSMENT = '1'
  repo.findCollecting.mockResolvedValue(collecting)
  repo.latestSnapshot.mockResolvedValue(snapshotRow)
  repo.startCollecting.mockResolvedValue({ id: 'a1', rowVersion: 1 })
  repo.putResponse.mockResolvedValue({ rowVersion: 2 })
  repo.publish.mockResolvedValue(snapshotRow)
  repo.snapshotById.mockResolvedValue(snapshotRow)
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_HPDI_ASSESSMENT; else process.env.DXOS_HPDI_ASSESSMENT = before })

describe('HPDI-Mini role by route matrix (4 roles x 5 routes)', () => {
  const cases = Object.entries(MATRIX).flatMap(([role, routes]) => Object.entries(routes).map(([route, status]) => [role, route, status] as const))
  it.each(cases)('%s on %s -> %i', async (role, route, status) => {
    signIn(role)
    expect((await ROUTES[route]()).status).toBe(status)
  })

  it('a refused role never reaches the repository', async () => {
    for (const [role, routes] of Object.entries(MATRIX)) {
      for (const [route, status] of Object.entries(routes)) {
        if (status !== 403) continue
        signIn(role)
        await ROUTES[route]()
      }
    }
    Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())
  })

  it('with the switch off every role gets 404 on every route', async () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    for (const role of Object.keys(MATRIX)) {
      signIn(role)
      for (const route of Object.keys(ROUTES)) expect((await ROUTES[route]()).status).toBe(404)
    }
    Object.values(repo).forEach((fn) => expect(fn).not.toHaveBeenCalled())
  })
})

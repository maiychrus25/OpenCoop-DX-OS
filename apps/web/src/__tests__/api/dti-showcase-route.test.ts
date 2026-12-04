/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { UnauthorizedError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'
import * as route from '@/app/api/assessments/dti-showcase/route'
import { SHOWCASE_ARCHETYPES } from '@/domain/dti/dti-topsis-hpdi-engine'

const findByCode = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/farm/PrismaHtxProfileRepository', () => ({
  PrismaHtxProfileRepository: jest.fn(() => ({ findByCode })),
}))

const beforeShowcase = process.env.DXOS_SHOWCASE_MODE
const beforeDemoRealm = process.env.DXOS_DEMO_REALM

const signIn = (role: string) =>
  (requireTenant as jest.Mock).mockResolvedValue({
    userId: `${role}-1`,
    role,
    htxCode: 'TC',
    htxProfileId: 'htx-tc',
    enabledPacks: ['tea-core'],
  })

const req = (method: string, body?: unknown, query = '') =>
  new Request(`http://x/api/assessments/dti-showcase${query}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_SHOWCASE_MODE = '1'
  delete process.env.DXOS_DEMO_REALM
  findByCode.mockResolvedValue({ id: 'htx-tc', name: 'HTX Chè Tân Cương', enabledPacks: ['tea-core'] })
})

afterAll(() => {
  if (beforeShowcase === undefined) delete process.env.DXOS_SHOWCASE_MODE
  else process.env.DXOS_SHOWCASE_MODE = beforeShowcase
  if (beforeDemoRealm === undefined) delete process.env.DXOS_DEMO_REALM
  else process.env.DXOS_DEMO_REALM = beforeDemoRealm
})

it('returns 404 before auth when DXOS_SHOWCASE_MODE is off', async () => {
  delete process.env.DXOS_SHOWCASE_MODE
  signIn('manager')
  const g = await route.GET(req('GET'), {})
  const p = await route.POST(req('POST', { archetypeId: 'tan_cuong_transition' }), {})
  expect(g.status).toBe(404)
  expect(p.status).toBe(404)
  expect(requireTenant).not.toHaveBeenCalled()
})

it('returns 401 when unauthenticated and 403 for non-manager roles', async () => {
  ;(requireTenant as jest.Mock).mockRejectedValueOnce(new UnauthorizedError())
  expect((await route.GET(req('GET'), {})).status).toBe(401)

  signIn('officer')
  expect((await route.GET(req('GET'), {})).status).toBe(403)
  expect((await route.POST(req('POST', { archetypeId: 'tan_cuong_transition' }), {})).status).toBe(403)

  signIn('farmer')
  expect((await route.GET(req('GET'), {})).status).toBe(403)
})

it('GET returns catalog, 4 evaluated archetypes, and cooperative metadata with JSON-safe types', async () => {
  signIn('manager')
  const res = await route.GET(req('GET'), {})
  expect(res.status).toBe(200)
  const payload = await res.json()
  expect(payload.data.methodId).toBe('dti-qd1567-agri-ref@1.0')
  expect(payload.data.catalog.solutions).toHaveLength(28)
  expect(Object.keys(payload.data.archetypes)).toEqual(
    expect.arrayContaining(['tan_cuong_transition', 'tech_illusion_trap', 'starter_paper_coop', 'elite_diamond_dxos']),
  )
  expect(payload.data.cooperative.htxCode).toBe('TC')
})

it('POST evaluates custom payload, exports CSV on ?format=csv, and rejects invalid supp/solution inputs', async () => {
  signIn('manager')
  const validBody = {
    archetypeId: 'custom',
    input: SHOWCASE_ARCHETYPES.tan_cuong_transition.input,
  }
  const ok = await route.POST(req('POST', validBody), {})
  expect(ok.status).toBe(200)
  const okJson = await ok.json()
  expect(okJson.data.evaluation.dti.topsisScore).toBeGreaterThan(0)
  expect(okJson.data.evaluation.hpdiFull.H + okJson.data.evaluation.hpdiFull.P + okJson.data.evaluation.hpdiFull.D + okJson.data.evaluation.hpdiFull.I).toBeCloseTo(100, 1)

  const csvRes = await route.POST(req('POST', validBody, '?format=csv'), {})
  expect(csvRes.status).toBe(200)
  expect(csvRes.headers.get('content-type')).toContain('text/csv')
  const csvText = await csvRes.text()
  expect(csvText).toContain('dti-qd1567-agri-ref@1.0')

  const badSolution = await route.POST(
    req('POST', {
      input: {
        ...SHOWCASE_ARCHETYPES.tan_cuong_transition.input,
        selectedSolutions: ['AGRI-7.2-99'],
      },
    }),
    {},
  )
  expect(badSolution.status).toBe(422)

  const badSupp = await route.POST(
    req('POST', {
      input: {
        ...SHOWCASE_ARCHETYPES.tan_cuong_transition.input,
        supp: { P: null, D: '0.5', I: '0.66' },
      },
    }),
    {},
  )
  expect(badSupp.status).toBe(422)
})

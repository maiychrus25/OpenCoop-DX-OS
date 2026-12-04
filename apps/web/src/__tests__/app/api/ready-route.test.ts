/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

jest.mock('@/auth', () => ({ auth: jest.fn((handler: unknown) => handler) }))

const mockQueryRaw = jest.fn()
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
  },
}))

import { GET } from '@/app/api/ready/route'
import { checkReadiness } from '@/lib/api/readiness-probe'
import { resolveAuthRedirect } from '@/middleware'

describe('GET /api/ready', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.READINESS_KEYCLOAK_URL
    delete process.env.KEYCLOAK_HEALTH_URL
    delete process.env.READINESS_GATEWAY_URL
    global.fetch = originalFetch
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  test('returns 200 ready when SELECT 1 succeeds and contains no cooperative data', async () => {
    mockQueryRaw.mockResolvedValueOnce([{ '?column?': 1 }])

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.status).toBe('ready')
    expect(body.checks).toEqual({
      database: 'ok',
      keycloak: 'skipped',
      gateway: 'skipped',
    })
    expect(typeof body.timestamp).toBe('string')
    expect(Object.keys(body).sort()).toEqual(['checks', 'status', 'timestamp'])
    expect(mockQueryRaw).toHaveBeenCalledTimes(1)
  })

  test('returns 503 not_ready when database probe fails without leaking error details', async () => {
    mockQueryRaw.mockRejectedValueOnce(new Error('postgres://secret-user:secret-pass@db:5432/agrimarket'))

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.status).toBe('not_ready')
    expect(body.checks.database).toBe('error')
    expect(JSON.stringify(body)).not.toContain('secret-pass')
    expect(JSON.stringify(body)).not.toContain('agrimarket')
  })

  test('checkReadiness supports injectable database, keycloak, and gateway probes', async () => {
    const allOk = await checkReadiness({
      checkDatabase: async () => true,
      checkKeycloak: async () => true,
      checkGateway: async () => true,
    })
    expect(allOk.status).toBe('ready')
    expect(allOk.checks).toEqual({ database: 'ok', keycloak: 'ok', gateway: 'ok' })

    const kcDown = await checkReadiness({
      checkDatabase: async () => true,
      checkKeycloak: async () => false,
      checkGateway: async () => true,
    })
    expect(kcDown.status).toBe('not_ready')
    expect(kcDown.checks).toEqual({ database: 'ok', keycloak: 'error', gateway: 'ok' })

    const gwDown = await checkReadiness({
      checkDatabase: async () => true,
      checkKeycloak: async () => true,
      checkGateway: async () => {
        throw new Error('gateway timeout')
      },
    })
    expect(gwDown.status).toBe('not_ready')
    expect(gwDown.checks).toEqual({ database: 'ok', keycloak: 'ok', gateway: 'error' })
  })

  test('checkReadiness probes configured READINESS_KEYCLOAK_URL with fetch', async () => {
    process.env.READINESS_KEYCLOAK_URL = 'http://keycloak:8080/health/ready'
    global.fetch = jest.fn(async () => new Response('ok', { status: 200 })) as unknown as typeof fetch

    const res = await checkReadiness({ checkDatabase: async () => true })
    expect(res.status).toBe('ready')
    expect(res.checks.keycloak).toBe('ok')
  })

  test('middleware allows unauthenticated requests to /api/ready', () => {
    expect(resolveAuthRedirect('/api/ready', false, undefined)).toBeNull()
    expect(resolveAuthRedirect('/api/ready/', false, undefined)).toBeNull()
  })
})

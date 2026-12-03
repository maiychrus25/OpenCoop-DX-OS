/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

jest.mock('@/auth', () => ({ auth: jest.fn((handler: unknown) => handler) }))

import middleware from '@/middleware'

const S = { user: { id: 'u1', role: 'accountant', roles: ['accountant'] } }

// The default export is the handler itself under the mock above.
const run = (path: string, session: unknown, headers: Record<string, string> = {}) =>
  (middleware as unknown as (req: unknown) => Response)({
    auth: session,
    nextUrl: new URL('http://localhost' + path),
    url: 'http://localhost' + path,
    headers: new Headers(headers),
  })

describe('middleware with an expired session', () => {
  test('answers 401 to an API call whose session refresh failed', async () => {
    const res = run('/api/leaf-tickets', { ...S, error: 'RefreshFailed' })
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('UNAUTHORIZED')
    expect(run('/api/leaf-tickets', S).status).not.toBe(401)
  })

  test('sends a page request whose session refresh failed to /login', () => {
    const res = run('/accountant/ledger', { ...S, error: 'RefreshFailed' })
    expect(res.headers.get('location')).toMatch(/\/login$/)
  })

  test('answers 401 to a service bearer token on a user route', () => {
    expect(run('/api/leaf-tickets', null, { Authorization: 'Bearer service-token-not-real' }).status).toBe(401)
  })
})

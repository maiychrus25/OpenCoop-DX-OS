// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

/** Fake `fetch` for the document lifecycle screens: every call is recorded; a route nobody declared answers 599 so a test fails loudly. */

export interface FakeCall {
  method: string
  url: string
  body: any
  headers: Record<string, string>
}

export type FakeRoute = (call: FakeCall) => FakeResponse

/** The part of a Response the screens read (`ok`, `status`, `json()`); a plain object, so one route answers any number of calls. */
export interface FakeResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

export const reply = (status: number, body: unknown = null): FakeResponse => ({ ok: status >= 200 && status < 300, status, json: async () => body })

export const json = (status: number, body: unknown): FakeResponse => reply(status, body)

export const apiError = (status: number, code: string, message = 'Lỗi', extra: Record<string, unknown> = {}): FakeResponse =>
  reply(status, { error: { code, message, ...extra } })

/** Routes are keyed by `METHOD /path` (the query string is ignored). */
export function fakeFetch(routes: Record<string, FakeRoute | FakeResponse>) {
  const calls: FakeCall[] = []
  const fn = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const path = url.split('?')[0]
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>))
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    calls.push({ method, url, body, headers })
    const route = routes[`${method} ${path}`]
    if (!route) return reply(599, { error: { code: 'UNDECLARED', message: `${method} ${path}` } })
    return typeof route === 'function' ? route({ method, url, body, headers }) : route
  })
  return { fn, calls, callsTo: (key: string) => calls.filter((c) => `${c.method} ${c.url.split('?')[0]}` === key) }
}

export const ME = 'u-me'
export const OTHER = 'u-other'

export const catalogRow = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  title: 'Quy trình sấy',
  zone: 'AREAS',
  doc_kind: 'SOP',
  state: 'ACTIVE',
  space_id: null,
  classification: 'INTERNAL',
  ai_allowed: true,
  current_version: { id: 'v1', version_no: 1, file_name: 'quy-trinh.pdf', effective_from: '2026-12-01T00:00:00.000Z' },
  latest_version: { id: 'v2', version_no: 2, review_state: 'SUBMITTED' },
  ...over,
})

export const historyOf = (versions: Record<string, unknown>[], currentVersionId: string | null = 'v1') => ({
  document_id: 'd1',
  current_version_id: currentVersionId,
  versions,
})

export const version = (over: Record<string, unknown> = {}) => ({
  id: 'v2',
  version_no: 2,
  review_state: 'SUBMITTED',
  created_by_id: OTHER,
  reviewed_by_id: null,
  sha256: 'b'.repeat(64),
  size_bytes: 12,
  file_name: 'quy-trinh-2.pdf',
  ...over,
})

export const ragDifference = (over: Record<string, unknown> = {}) => ({
  from: 'A',
  to: 'B',
  entering: [{ id: 'd1', level: 'INTERNAL' }],
  leaving: [],
  legacy_files_entering: 3,
  legacy_files_leaving: 0,
  ...over,
})

export const ragStatus = (over: Record<string, unknown> = {}) => ({ phase: 'A', pending: null, history: [], ...over })

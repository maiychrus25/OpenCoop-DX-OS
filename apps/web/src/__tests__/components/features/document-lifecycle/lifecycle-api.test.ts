// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { lifecycleApi, LifecycleError } from '@/components/features/document-lifecycle/lifecycle-api'
import { fakeFetch, reply } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

test('a 2xx answer with no body is an answer: the call resolves with null, it is not a connection error', async () => {
  global.fetch = fakeFetch({ 'POST /api/documents/d1/versions/v1/complete': reply(200) }).fn as unknown as typeof fetch
  await expect(lifecycleApi.complete('d1', 'v1')).resolves.toBeNull()
})

test('no answer at all is LifecycleError with status 0', async () => {
  global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
  await expect(lifecycleApi.catalog()).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
  await expect(lifecycleApi.catalog()).rejects.toBeInstanceOf(LifecycleError)
})

test('an error answer keeps the API code and its extra fields', async () => {
  global.fetch = fakeFetch({
    'POST /api/documents/d1/publish': reply(409, { error: { code: 'UPLOAD_WINDOW_OPEN', message: 'x', opens_at: '2026-12-04T03:00:00.000Z' } }),
  }).fn as unknown as typeof fetch
  await expect(lifecycleApi.publish('d1', 'v1', null, null, 'key-one-1')).rejects.toMatchObject({ status: 409, code: 'UPLOAD_WINDOW_OPEN', details: { opens_at: '2026-12-04T03:00:00.000Z' } })
})

test('the caller keeps the Idempotency-Key of the intent: it is the header of the request', async () => {
  const net = fakeFetch({ 'POST /api/documents/d1/withdraw': reply(200, { data: {} }) })
  global.fetch = net.fn as unknown as typeof fetch
  await lifecycleApi.withdraw('d1', 'v1', null, 'intent-1')
  expect(net.callsTo('POST /api/documents/d1/withdraw')[0].headers['Idempotency-Key']).toBe('intent-1')
})

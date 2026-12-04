/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { requireTenant } from '@/lib/api/tenant'
import { GET as listRoute } from '@/app/api/workflow-runs/route'
import { GET as traceRoute } from '@/app/api/workflow-runs/trace/route'
import { GET as workflowsRoute } from '@/app/api/workflow-runs/workflows/route'
import { GET as metricsRoute } from '@/app/api/workflow-runs/metrics/route'
import { POST as triageRoute } from '@/app/api/workflow-runs/[id]/triage/route'

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
const store = { list: jest.fn(), trace: jest.fn(), inventory: jest.fn(), metrics: jest.fn(), triage: jest.fn() }
jest.mock('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore', () => ({ PostgresWorkflowRunStore: jest.fn(() => store) }))
const isEnabledFor = jest.fn()
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({ PrismaInstalledAppRepository: jest.fn(() => ({ isEnabledFor })) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }))

const ID = '11111111-1111-4111-8111-111111111111'
const url = (path: string) => `http://web/api/workflow-runs${path}`
const get = (path = '') => new Request(url(path))
const post = (body: unknown) => new Request(url(`/${ID}/triage`), { method: 'POST', body: JSON.stringify(body) })
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) })
const as = (role: string, htxCode = 'TC') => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'm1', role, htxCode, htxProfileId: 'p1' })
const routes = {
  list: () => listRoute(get(), {}),
  trace: () => traceRoute(get('/trace?correlationId=outbox:5'), {}),
  workflows: () => workflowsRoute(get('/workflows'), {}),
  metrics: () => metricsRoute(get('/metrics'), {}),
  triage: () => triageRoute(post({ action: 'dismiss', reason_code: 'not_needed' }), ctx()),
}
const untouched = () => Object.values(store).every((f) => f.mock.calls.length === 0)

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_WORKFLOW_RUNS = '1'
  delete process.env.DXOS_WORKFLOW_RETRY
  as('manager')
  store.list.mockResolvedValue({ items: [], next: null })
  store.metrics.mockResolvedValue({ counts: { running: 0, done: 0, skipped: 0, limited: 0, failed: 0, dead_letter: 0, dismissed: 0 }, oldestDueAgeSeconds: null })
})
afterEach(() => {
  delete process.env.DXOS_WORKFLOW_RUNS
  delete process.env.DXOS_WORKFLOW_RETRY
})

describe('the switch (DXOS_WORKFLOW_RUNS)', () => {
  test.each([['unset', undefined], ['empty', ''], ['0', '0'], ['false', 'false']])('%s: the switch off answers 404 before auth reads, on every route', async (_n, value) => {
    if (value === undefined) delete process.env.DXOS_WORKFLOW_RUNS
    else process.env.DXOS_WORKFLOW_RUNS = value
    for (const call of Object.values(routes)) expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(untouched()).toBe(true)
  })
  test('"true" turns it on', async () => {
    process.env.DXOS_WORKFLOW_RUNS = 'true'
    expect((await routes.list()).status).toBe(200)
  })
})

describe('who may call', () => {
  test.each(['officer', 'accountant', 'farmer'])('%s gets 403 on every route and nothing is read', async (role) => {
    as(role)
    for (const call of Object.values(routes)) expect((await call()).status).toBe(403)
    expect(untouched()).toBe(true)
  })
  test('a caller who is not signed in is refused before anything is read', async () => {
    const { UnauthorizedError } = jest.requireActual('@/domain/errors')
    ;(requireTenant as jest.Mock).mockRejectedValue(new UnauthorizedError())
    expect((await routes.list()).status).toBe(401)
    expect(untouched()).toBe(true)
  })
})

describe('GET /api/workflow-runs', () => {
  test('lists the cooperative of the session, whatever the query says about a cooperative', async () => {
    as('manager', 'TC')
    const res = await listRoute(get('?htx_code=XX&htxCode=XX&status=failed&op=care.nudge_staff'), {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { items: [], nextCursor: null } })
    expect(store.list).toHaveBeenCalledWith('TC', { status: 'failed', op: 'care.nudge_staff', after: undefined })
  })
  test.each([['an unknown status', '?status=weird'], ['an op outside the fixed list (a marker is never listed)', '?op=care.feedback_asked'], ['a cursor that is not ours', '?cursor=abc']])('400 for %s', async (_n, query) => {
    expect((await listRoute(get(query), {})).status).toBe(400)
    expect(store.list).not.toHaveBeenCalled()
  })
  test('the cursor of one page opens the next page at the same position', async () => {
    const next = { createdAt: '2026-12-04 10:00:00.123456+00', op: 'care.nudge_staff', subject: 'event:9', day: '2000-01-01' }
    store.list.mockResolvedValueOnce({ items: [], next })
    const first = (await (await listRoute(get(), {})).json()).data.nextCursor as string
    expect(typeof first).toBe('string')
    await listRoute(get(`?cursor=${first}`), {})
    expect(store.list).toHaveBeenLastCalledWith('TC', { status: undefined, op: undefined, after: next })
  })
})

describe('GET /api/workflow-runs/trace', () => {
  test('answers the trigger, deliveries and runs of the cooperative, and 404 for an event that is not its own', async () => {
    store.trace.mockResolvedValueOnce({ trigger: { eventId: 5, topic: 'chat.session.idle', occurredAt: 'x' }, deliveries: [], runs: [] })
    const ok = await routes.trace()
    expect(ok.status).toBe(200)
    expect((await ok.json()).data).toMatchObject({ correlationId: 'outbox:5', trigger: { eventId: 5 } })
    expect(store.trace).toHaveBeenCalledWith('TC', { kind: 'outbox', eventId: 5 })
    store.trace.mockResolvedValueOnce(null)
    expect((await routes.trace()).status).toBe(404)
  })
  test('400 for a correlation id that is neither outbox: nor schedule:', async () => {
    expect((await traceRoute(get('/trace?correlationId=whatever'), {})).status).toBe(400)
    expect((await traceRoute(get('/trace'), {})).status).toBe(400)
  })
  test('trace never returns last_error: the store never selects it and the answer carries no error text', async () => {
    const source = readFileSync(join(process.cwd(), 'src/infrastructure/db/workflow-core/PostgresWorkflowRunStore.ts'), 'utf-8')
    expect(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')).not.toMatch(/last_error/)
    store.trace.mockResolvedValueOnce({
      trigger: null,
      deliveries: [{ consumer: 'n8n', failed: { attempts: 12, errorClass: 'transient', statusCode: 502, failedAt: 'x' } }],
      runs: [],
    })
    const body = JSON.stringify(await (await routes.trace()).json())
    expect(body).not.toMatch(/last_error|message/)
    expect(body).toContain('"errorClass":"transient"')
  })
})

describe('GET /api/workflow-runs/workflows and /metrics', () => {
  test('the inventory carries the version, the enabled state, and says the editor is a draft that cannot be published', async () => {
    store.inventory.mockResolvedValue([{ appId: 'tea-shop', appName: 'Cửa hàng', appVersion: '1.2.0', manifest: { workflows: [{ name: 'idle', file: 'a.json', on: 'chat.session.idle', ops: ['care.nudge_staff'] }, { name: 'digest', file: 'b.json', ops: ['care.daily_digest'] }] } }])
    isEnabledFor.mockResolvedValue(true)
    expect((await (await routes.workflows()).json()).data).toEqual({
      items: [{ appId: 'tea-shop', appName: 'Cửa hàng', appVersion: '1.2.0', enabled: true, workflows: [{ name: 'idle', file: 'a.json', on: 'chat.session.idle', ops: ['care.nudge_staff'] }, { name: 'digest', file: 'b.json', on: null, ops: ['care.daily_digest'] }] }],
      editor: { mode: 'draft_only', publish: false },
    })
    expect(isEnabledFor).toHaveBeenCalledWith('tea-shop', 'TC')
  })
  test('metrics with no runs is insufficient_evidence, not zeros presented as real', async () => {
    const { data } = await (await routes.metrics()).json()
    expect(data).toMatchObject({ dataStatus: 'insufficient_evidence', retryEnabled: false, oldestDueAgeSeconds: null })
    expect(data.counts.dead_letter).toBe(0)
  })
  test('metrics with runs is real, and reports whether the retry switch is on', async () => {
    process.env.DXOS_WORKFLOW_RETRY = '1'
    store.metrics.mockResolvedValue({ counts: { running: 0, done: 4, skipped: 1, limited: 0, failed: 2, dead_letter: 1, dismissed: 0 }, oldestDueAgeSeconds: 90 })
    expect((await (await routes.metrics()).json()).data).toMatchObject({ dataStatus: 'real', retryEnabled: true, oldestDueAgeSeconds: 90 })
  })
})

describe('POST /api/workflow-runs/[id]/triage', () => {
  test('dismiss: passes the session cooperative and actor, and answers the new status', async () => {
    store.triage.mockResolvedValue({ outcome: 'triaged', statusBefore: 'dead_letter', op: 'care.nudge_staff' })
    const res = await routes.triage()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: ID, status: 'dismissed' } })
    expect(store.triage).toHaveBeenCalledWith('TC', ID, 'm1', 'dismiss', 'not_needed')
  })
  test('a run of another cooperative and an id that does not exist are 404 with the same answer', async () => {
    store.triage.mockResolvedValue({ outcome: 'not_found' })
    const other = await routes.triage()
    const missing = await triageRoute(post({ action: 'dismiss', reason_code: 'not_needed' }), ctx('22222222-2222-4222-8222-222222222222'))
    const malformed = await triageRoute(post({ action: 'dismiss', reason_code: 'not_needed' }), ctx('nope'))
    expect([other.status, missing.status, malformed.status]).toEqual([404, 404, 404])
    const bodies = await Promise.all([other, missing, malformed].map((r) => r.json()))
    expect(bodies[0]).toEqual(bodies[1])
    expect(bodies[0]).toEqual(bodies[2])
  })
  test('retry of a done run is 409 RUN_NOT_TRIAGEABLE', async () => {
    process.env.DXOS_WORKFLOW_RETRY = '1'
    store.triage.mockResolvedValue({ outcome: 'not_triageable' })
    const res = await triageRoute(post({ action: 'retry', reason_code: 'fixed_upstream' }), ctx())
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('RUN_NOT_TRIAGEABLE')
  })
  test('retry is 409 RETRY_DISABLED while the retry switch is off, and reads nothing; dismiss still works', async () => {
    const res = await triageRoute(post({ action: 'retry', reason_code: 'fixed_upstream' }), ctx())
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('RETRY_DISABLED')
    expect(store.triage).not.toHaveBeenCalled()
    store.triage.mockResolvedValue({ outcome: 'triaged', statusBefore: 'failed', op: 'care.daily_digest' })
    expect((await routes.triage()).status).toBe(200)
  })
  test('retry with the switch on answers failed (one more attempt)', async () => {
    process.env.DXOS_WORKFLOW_RETRY = '1'
    store.triage.mockResolvedValue({ outcome: 'triaged', statusBefore: 'dead_letter', op: 'care.nudge_staff' })
    expect((await (await triageRoute(post({ action: 'retry', reason_code: 'duplicate' }), ctx())).json()).data).toEqual({ id: ID, status: 'failed' })
  })
  test.each([
    ['no reason code', { action: 'dismiss' }],
    ['a free-text note instead of a code', { action: 'dismiss', note_vi: 'khách Lan gọi' }],
    ['an unknown reason code', { action: 'dismiss', reason_code: 'because' }],
    ['an unknown action', { action: 'delete', reason_code: 'other' }],
    ['no action', { reason_code: 'other' }],
  ])('400 for %s, and nothing is written', async (_n, body) => {
    expect((await triageRoute(post(body), ctx())).status).toBe(400)
    expect(store.triage).not.toHaveBeenCalled()
  })
  test('a note or a cooperative in the body never reaches the store', async () => {
    store.triage.mockResolvedValue({ outcome: 'triaged', statusBefore: 'failed', op: 'care.daily_digest' })
    await triageRoute(post({ action: 'dismiss', reason_code: 'other', note_vi: 'x', htx_code: 'XX' }), ctx())
    expect(store.triage).toHaveBeenCalledWith('TC', ID, 'm1', 'dismiss', 'other')
  })
})

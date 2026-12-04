/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { auth } from '@/auth'
import { DocumentLifecycleService } from '@/application/document/document-lifecycle.service'
import { lifecycleService } from '@/lib/api/document-lifecycle'
import { prisma } from '@/infrastructure/db/prisma.client'
import * as createDocument from '@/app/api/documents/create/route'
import * as spaces from '@/app/api/documents/spaces/route'
import * as closeSpace from '@/app/api/documents/spaces/[id]/close/route'
import * as catalog from '@/app/api/documents/catalog/route'
import * as adopt from '@/app/api/documents/adopt/route'
import * as versions from '@/app/api/documents/[id]/versions/route'
import * as complete from '@/app/api/documents/[id]/versions/[vid]/complete/route'
import * as submit from '@/app/api/documents/[id]/versions/[vid]/submit/route'
import * as review from '@/app/api/documents/[id]/versions/[vid]/review/route'
import * as versionUrl from '@/app/api/documents/[id]/versions/[vid]/url/route'
import * as publish from '@/app/api/documents/[id]/publish/route'
import * as withdraw from '@/app/api/documents/[id]/withdraw/route'
import * as history from '@/app/api/documents/[id]/history/route'
import * as classification from '@/app/api/documents/[id]/classification/route'
import * as certificate from '@/app/api/lot/[lot_code]/certificate/route'
import { FakeLifecyclePort, FakeObjectStore } from '../fixtures/document-lifecycle.fixture'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { htxProfile: { findUnique: jest.fn() }, htxMembership: { upsert: jest.fn() }, lot: { findUnique: jest.fn() }, $queryRaw: jest.fn() },
}))
jest.mock('@/lib/api/document-lifecycle', () => ({ ...jest.requireActual('@/lib/api/document-lifecycle'), lifecycleService: jest.fn() }))
jest.mock('@/infrastructure/storage/minio-storage.adapter', () => ({ MinioStorageAdapter: jest.fn(() => ({ getPresignedUrl: jest.fn().mockResolvedValue('https://signed/cert') })) }))

const mock = (fn: unknown) => fn as jest.Mock
const sha = (content: string | Buffer) => createHash('sha256').update(content).digest('hex')
const SEED_PATH = path.resolve(__dirname, '../../../../../docs/templates/para-tea-cooperative/3-resources/tea-cultivation-handbook/storage.md')
const SEED_KEY = 'para/TC/Resources/tea-cultivation-handbook/0b6f6a5e-1111-4222-8333-444455556666-storage.md'
const IDS: Record<string, string> = { TC: 'htx-tc', LB: 'htx-lb' }

let port: FakeLifecyclePort
let store: FakeObjectStore
let clock: () => Date
let labels: Map<string, 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'SECRET'>

const saved = process.env.DXOS_DOC_LIFECYCLE
afterAll(() => { if (saved === undefined) delete process.env.DXOS_DOC_LIFECYCLE; else process.env.DXOS_DOC_LIFECYCLE = saved })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_DOC_LIFECYCLE = '1'
  port = new FakeLifecyclePort()
  store = new FakeObjectStore()
  labels = new Map()
  // Every reading of the clock is 1000 s after the last, so a version is past its upload window when it is published; the window tests set `clock`.
  let tick = Date.now()
  clock = () => new Date(tick += 1_000_000)
  mock(lifecycleService).mockImplementation(() => new DocumentLifecycleService(port, store, async () => labels, () => clock()))
  mock(prisma.htxProfile.findUnique).mockImplementation(async ({ where }: { where: { htx_code: string } }) => ({ id: IDS[where.htx_code], htx_code: where.htx_code, name: 'HTX', crop_types: [] }))
  asUser('manager', 'mgr-1')
})

function asUser(role: string, id: string, htxCode = 'TC') { mock(auth).mockResolvedValue({ user: { id, role, htxCode, name: id } }) }

async function call(handler: (req: Request, ctx: never) => Promise<Response>, options: { params?: Record<string, string>; body?: unknown; headers?: Record<string, string>; method?: string; query?: string } = {}) {
  const request = new Request(`http://localhost/api/documents${options.query ?? ''}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: options.headers,
  })
  const response = await handler(request, { params: Promise.resolve(options.params ?? {}) } as never)
  return { status: response.status, body: await response.json().catch(() => null) as { data?: any; error?: { code: string; message: string } } | null }
}

const publishCall = (documentId: string, versionId: string, expected: string | null, key = 'pub-0001', note?: string) =>
  call(publish.POST, { params: { id: documentId }, body: { version_id: versionId, expected_current_version_id: expected, ...(note ? { note } : {}) }, headers: { 'idempotency-key': key } })

/** A document of the cooperative, with one completed DRAFT version written by `author` (the browser step is `store.put`). */
async function draftBy(author: { role: string; id: string }, content = '# SOP 1', options: { zone?: string; documentId?: string; htx?: string } = {}) {
  asUser(author.role, author.id, options.htx)
  let documentId = options.documentId
  if (!documentId) {
    const created = await call(createDocument.POST, { body: { title: 'Quy trình sao chè', zone: options.zone ?? 'RESOURCES' } })
    expect(created.status).toBe(201)
    documentId = created.body!.data.id as string
  }
  const started = await call(versions.POST, { params: { id: documentId }, body: { file_name: 'quy trinh.md', content_type: 'text/markdown' } })
  expect(started.status).toBe(201)
  const version = started.body!.data
  store.put(version.key, content)
  const done = await call(complete.POST, { params: { id: documentId, vid: version.version_id } })
  expect(done.status).toBe(200)
  return { documentId, versionId: version.version_id as string, key: version.key as string, sha256: done.body!.data.sha256 as string }
}

const OFFICER = { role: 'officer', id: 'off-1' }
const MANAGER_1 = { role: 'manager', id: 'mgr-1' }
const MANAGER_2 = { role: 'manager', id: 'mgr-2' }

async function submitAs(actor: { role: string; id: string }, ids: { documentId: string; versionId: string }) {
  asUser(actor.role, actor.id)
  return call(submit.POST, { params: { id: ids.documentId, vid: ids.versionId }, body: undefined, method: 'POST' })
}
async function reviewAs(actor: { role: string; id: string }, ids: { documentId: string; versionId: string }, decision = 'APPROVED', note?: string) {
  asUser(actor.role, actor.id)
  return call(review.POST, { params: { id: ids.documentId, vid: ids.versionId }, body: { decision, ...(note ? { note } : {}) } })
}
async function approved(author = OFFICER, reviewer = MANAGER_1, content = '# SOP 1') {
  const ids = await draftBy(author, content)
  expect((await submitAs(author, ids)).status).toBe(200)
  expect((await reviewAs(reviewer, ids)).status).toBe(200)
  return ids
}

describe('every new route', () => {
  const dummy = { params: { id: 'x', vid: 'y' } }
  const ROUTES: [string, (o?: object) => ReturnType<typeof call>][] = [
    ['GET /documents/catalog', () => call(catalog.GET)],
    ['GET /documents/spaces', () => call(spaces.GET)],
    ['POST /documents/spaces', () => call(spaces.POST, { body: { zone: 'AREAS', name: 'Pháp lý' } })],
    ['POST /documents/spaces/:id/close', () => call(closeSpace.POST, { ...dummy, body: { decisions: [] } })],
    ['POST /documents/create', () => call(createDocument.POST, { body: { title: 't', zone: 'AREAS' } })],
    ['POST /documents/adopt', () => call(adopt.POST, { body: { key: SEED_KEY } })],
    ['POST /documents/:id/versions', () => call(versions.POST, { ...dummy, body: { file_name: 'a.md', content_type: 'text/markdown' } })],
    ['POST /documents/:id/versions/:vid/complete', () => call(complete.POST, { ...dummy, method: 'POST' })],
    ['POST /documents/:id/versions/:vid/submit', () => call(submit.POST, { ...dummy, method: 'POST' })],
    ['POST /documents/:id/versions/:vid/review', () => call(review.POST, { ...dummy, body: { decision: 'APPROVED' } })],
    ['GET /documents/:id/versions/:vid/url', () => call(versionUrl.GET, dummy)],
    ['POST /documents/:id/publish', () => publishCall('x', 'y', null)],
    ['POST /documents/:id/withdraw', () => call(withdraw.POST, { ...dummy, body: { expected_current_version_id: null }, headers: { 'idempotency-key': 'wd-00001' } })],
    ['GET /documents/:id/history', () => call(history.GET, dummy)],
    ['PUT /documents/:id/classification', () => call(classification.PUT, { ...dummy, method: 'PUT', body: { classification: 'INTERNAL' } })],
  ]

  test.each(ROUTES)('%s: accountant and farmer get 403, also with the switch on', async (_name, run) => {
    for (const role of ['accountant', 'farmer']) {
      asUser(role, `${role}-1`)
      const result = await run()
      expect(result.status).toBe(403)
    }
  })

  test.each(ROUTES)('%s: does not exist while the switch is off', async (_name, run) => {
    process.env.DXOS_DOC_LIFECYCLE = ''
    mock(auth).mockResolvedValue(null) // no session at all: still 404, because the switch is looked at first
    expect((await run()).status).toBe(404)
    expect(mock(lifecycleService)).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
    expect(prisma.htxProfile.findUnique).not.toHaveBeenCalled()
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
  })

  test.each(ROUTES)('%s: needs a signed-in user', async (_name, run) => {
    mock(auth).mockResolvedValue(null)
    expect((await run()).status).toBe(401)
  })

  test('a platform admin has no cooperative and gets 403', async () => {
    asUser('platform_admin', 'root')
    expect((await call(catalog.GET)).status).toBe(403)
  })
})

describe('a document of another cooperative is not found', () => {
  test('every route that takes an id answers 404, and nothing changes', async () => {
    const ids = await approved()
    asUser('manager', 'other-mgr', 'LB')
    const before = JSON.stringify([port.documents, port.versions, port.publications])
    const probes = await Promise.all([
      call(versions.POST, { params: { id: ids.documentId }, body: { file_name: 'a.md', content_type: 'text/markdown' } }),
      call(complete.POST, { params: { id: ids.documentId, vid: ids.versionId }, method: 'POST' }),
      call(submit.POST, { params: { id: ids.documentId, vid: ids.versionId }, method: 'POST' }),
      call(review.POST, { params: { id: ids.documentId, vid: ids.versionId }, body: { decision: 'APPROVED' } }),
      call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } }),
      publishCall(ids.documentId, ids.versionId, null, 'oth-0001'),
      call(withdraw.POST, { params: { id: ids.documentId }, body: { expected_current_version_id: null }, headers: { 'idempotency-key': 'oth-0002' } }),
      call(history.GET, { params: { id: ids.documentId } }),
      call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'PUBLIC' } }),
    ])
    expect(probes.map((p) => p.status)).toEqual(Array(9).fill(404))
    expect(JSON.stringify([port.documents, port.versions, port.publications])).toBe(before)
    expect((await call(catalog.GET)).body!.data).toEqual([])
  })

  test('a space of another cooperative cannot be closed and a document cannot join it', async () => {
    const space = (await call(spaces.POST, { body: { zone: 'AREAS', name: 'Pháp lý' } })).body!.data
    asUser('manager', 'other-mgr', 'LB')
    expect((await call(closeSpace.POST, { params: { id: space.id }, body: { decisions: [] } })).status).toBe(404)
    expect((await call(createDocument.POST, { body: { title: 'x', zone: 'AREAS', space_id: space.id } })).status).toBe(404)
  })
})

describe('upload, scan, review and publish', () => {
  test('a version gets a new immutable key, and the hash and size are the server\'s', async () => {
    const first = await draftBy(OFFICER, 'bản một')
    const second = await draftBy(OFFICER, 'bản hai', { documentId: first.documentId })
    expect(first.key).toMatch(/^para\/TC\/_store\/[^/]+\/v0001\/quy_trinh\.md$/)
    expect(second.key).toBe(first.key.replace('v0001', 'v0002'))
    expect(first.sha256).toBe(sha('bản một'))
    expect(port.versions.find((v) => v.id === first.versionId)?.sizeBytes).toBe(Buffer.byteLength('bản một'))
  })

  test('the upload policy accepts one key and a type from the allowed list', async () => {
    const created = await call(createDocument.POST, { body: { title: 'x', zone: 'AREAS' } })
    const started = await call(versions.POST, { params: { id: created.body!.data.id }, body: { file_name: 'a.html', content_type: 'text/html' } })
    expect(started.status).toBe(400)
    expect(started.body!.error!.code).toBe('DOCUMENT_TYPE_NOT_ALLOWED')
    const folder = await call(versions.POST, { params: { id: created.body!.data.id }, body: { file_name: '.folder', content_type: 'application/x-directory' } })
    expect(folder.status).toBe(400)
  })

  test('completing before the file is in the store is 409, and a second completion returns the first', async () => {
    asUser('officer', 'off-1')
    const created = await call(createDocument.POST, { body: { title: 'x', zone: 'AREAS' } })
    const documentId = created.body!.data.id as string
    const started = (await call(versions.POST, { params: { id: documentId }, body: { file_name: 'a.md', content_type: 'text/markdown' } })).body!.data
    const missing = await call(complete.POST, { params: { id: documentId, vid: started.version_id }, method: 'POST' })
    expect([missing.status, missing.body!.error!.code]).toEqual([409, 'UPLOAD_MISSING'])
    store.put(started.key, 'x')
    const first = await call(complete.POST, { params: { id: documentId, vid: started.version_id }, method: 'POST' })
    store.put(started.key, 'replaced after completion')
    const again = await call(complete.POST, { params: { id: documentId, vid: started.version_id }, method: 'POST' })
    expect(again.body!.data.sha256).toBe(first.body!.data.sha256)
  })

  test('only the author completes and submits a version', async () => {
    const ids = await draftBy(OFFICER)
    asUser('officer', 'off-2')
    expect((await call(complete.POST, { params: { id: ids.documentId, vid: ids.versionId }, method: 'POST' })).status).toBe(403)
    expect((await submitAs({ role: 'officer', id: 'off-2' }, ids)).status).toBe(403)
    expect((await submitAs(MANAGER_1, ids)).status).toBe(403)
  })

  test('a version goes to review only when the scanner found the object clean', async () => {
    const ids = await draftBy(OFFICER)
    for (const verdict of ['pending', 'quarantined'] as const) {
      store.scans.set(ids.key, verdict)
      const refused = await submitAs(OFFICER, ids)
      expect([refused.status, refused.body!.error!.code]).toEqual([409, 'SCAN_NOT_CLEAN'])
    }
    store.scans.set(ids.key, 'clean')
    expect((await submitAs(OFFICER, ids)).status).toBe(200)
    expect((await submitAs(OFFICER, ids)).status).toBe(409)
  })

  test('an object replaced after the hash cannot be submitted or published', async () => {
    const ids = await draftBy(OFFICER)
    store.put(ids.key, 'replaced', 'text/markdown', 'clean')
    expect((await submitAs(OFFICER, ids)).body!.error!.code).toBe('OBJECT_CHANGED')

    const other = await draftBy(OFFICER)
    expect((await submitAs(OFFICER, other)).status).toBe(200)
    expect((await reviewAs(MANAGER_1, other)).status).toBe(200)
    store.put(other.key, 'replaced after approval', 'text/markdown', 'clean')
    asUser('manager', 'mgr-1')
    expect((await publishCall(other.documentId, other.versionId, null)).body!.error!.code).toBe('OBJECT_CHANGED')
  })

  test('review: the author never approves; an approval needs a submitted version; a rejection needs a reason', async () => {
    const own = await draftBy(MANAGER_1)
    expect((await submitAs(MANAGER_1, own)).status).toBe(200)
    const self = await reviewAs(MANAGER_1, own)
    expect([self.status, self.body!.error!.code]).toEqual([403, 'SELF_APPROVAL_FORBIDDEN'])
    expect(port.versions.find((v) => v.id === own.versionId)?.reviewState).toBe('SUBMITTED')
    expect((await reviewAs(MANAGER_2, own, 'REJECTED')).status).toBe(400)
    expect((await reviewAs(MANAGER_2, own, 'REJECTED', 'sai số liệu')).status).toBe(200)
    expect((await reviewAs(MANAGER_2, own)).status).toBe(409)

    const draft = await draftBy(OFFICER)
    expect((await reviewAs(MANAGER_1, draft)).body!.error!.code).toBe('NOT_SUBMITTED')
    asUser('officer', 'off-1')
    expect((await call(review.POST, { params: { id: draft.documentId, vid: draft.versionId }, body: { decision: 'APPROVED' } })).status).toBe(403)
  })

  test('one manager only: the officer drafts, the manager approves and publishes; the manager\'s own draft cannot be published by that manager', async () => {
    const ids = await approved(OFFICER, MANAGER_1)
    asUser('manager', 'mgr-1')
    const published = await publishCall(ids.documentId, ids.versionId, null)
    expect(published.status).toBe(200)
    expect(published.body!.data).toMatchObject({ document_id: ids.documentId, version_id: ids.versionId, version_no: 1, action: 'PUBLISH', replayed: false })

    const own = await draftBy(MANAGER_1)
    expect((await submitAs(MANAGER_1, own)).status).toBe(200)
    expect((await reviewAs(MANAGER_2, own)).status).toBe(200)
    asUser('manager', 'mgr-1')
    const self = await publishCall(own.documentId, own.versionId, null, 'self-001')
    expect([self.status, self.body!.error!.code]).toEqual([403, 'SELF_APPROVAL_FORBIDDEN'])
    asUser('manager', 'mgr-2')
    expect((await publishCall(own.documentId, own.versionId, null, 'self-002')).status).toBe(200)
  })

  test('only an approved version is published', async () => {
    const ids = await draftBy(OFFICER)
    asUser('manager', 'mgr-1')
    expect((await publishCall(ids.documentId, ids.versionId, null)).body!.error!.code).toBe('VERSION_NOT_APPROVED')
  })

  test('a SECRET document is never published', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    expect((await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'SECRET' } })).status).toBe(200)
    expect((await publishCall(ids.documentId, ids.versionId, null)).body!.error!.code).toBe('SECRET_NOT_PUBLISHABLE')
  })

  test('an archived document takes no new version', async () => {
    const ids = await draftBy(OFFICER)
    port.documents.find((d) => d.id === ids.documentId)!.state = 'ARCHIVED'
    asUser('officer', 'off-1')
    const refused = await call(versions.POST, { params: { id: ids.documentId }, body: { file_name: 'a.md', content_type: 'text/markdown' } })
    expect([refused.status, refused.body!.error!.code]).toEqual([409, 'DOCUMENT_ARCHIVED'])
  })
})

describe('publish: idempotency and the expected version', () => {
  test('needs the Idempotency-Key header and expected_current_version_id', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    const noKey = await call(publish.POST, { params: { id: ids.documentId }, body: { version_id: ids.versionId, expected_current_version_id: null } })
    expect([noKey.status, noKey.body!.error!.code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED'])
    const shortKey = await call(publish.POST, { params: { id: ids.documentId }, body: { version_id: ids.versionId, expected_current_version_id: null }, headers: { 'idempotency-key': 'short' } })
    expect(shortKey.status).toBe(400)
    const noExpected = await call(publish.POST, { params: { id: ids.documentId }, body: { version_id: ids.versionId }, headers: { 'idempotency-key': 'pub-0001' } })
    expect(noExpected.status).toBe(400)
    expect(port.publications).toHaveLength(0)
  })

  test('a stale expected id is 409 and names the current version; nothing is published', async () => {
    const first = await approved()
    asUser('manager', 'mgr-1')
    expect((await publishCall(first.documentId, first.versionId, null, 'pub-0001')).status).toBe(200)
    const second = await draftBy(OFFICER, '# SOP 2', { documentId: first.documentId })
    expect((await submitAs(OFFICER, second)).status).toBe(200)
    expect((await reviewAs(MANAGER_1, second)).status).toBe(200)
    asUser('manager', 'mgr-1')
    const stale = await publishCall(first.documentId, second.versionId, null, 'pub-0002')
    expect([stale.status, stale.body!.error!.code]).toEqual([409, 'STALE_EXPECTED_VERSION'])
    expect(stale.body!.error).toMatchObject({ current_version_id: first.versionId })
    expect(port.documents.find((d) => d.id === first.documentId)?.currentVersionId).toBe(first.versionId)
    expect((await publishCall(first.documentId, second.versionId, first.versionId, 'pub-0003')).status).toBe(200)
    expect(port.documents.find((d) => d.id === first.documentId)?.currentVersionId).toBe(second.versionId)
  })

  test('the same key with the same body returns the first result, also when the expected id is no longer current', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    const first = await publishCall(ids.documentId, ids.versionId, null, 'pub-0001', 'note')
    const replay = await publishCall(ids.documentId, ids.versionId, null, 'pub-0001', 'note')
    expect(replay.status).toBe(200)
    expect(replay.body!.data).toMatchObject({ ...first.body!.data, replayed: true })
    expect(replay.body!.data.effective_from).toBe(first.body!.data.effective_from)
    expect(port.publications).toHaveLength(1)
  })

  test('the same key with another request is 409', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null, 'pub-0001', 'note')
    const other = await publishCall(ids.documentId, ids.versionId, null, 'pub-0001', 'another note')
    expect([other.status, other.body!.error!.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED'])
    expect(port.publications).toHaveLength(1)
  })

  test('two publishes of the same expected version: exactly one wins', async () => {
    const first = await approved()
    const second = await draftBy(OFFICER, '# SOP 2', { documentId: first.documentId })
    await submitAs(OFFICER, second)
    await reviewAs(MANAGER_1, second)
    asUser('manager', 'mgr-1')
    const results = await Promise.all([
      publishCall(first.documentId, first.versionId, null, 'race-001'),
      publishCall(first.documentId, second.versionId, null, 'race-002'),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect(port.publications).toHaveLength(1)
  })

  test('withdraw is idempotent too, and leaves the document without an effective version', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null, 'pub-0001')
    const send = (expected: string | null, key = 'wd-00001') => call(withdraw.POST, { params: { id: ids.documentId }, body: { expected_current_version_id: expected, note: 'hết hiệu lực' }, headers: { 'idempotency-key': key } })
    expect((await send(null)).body!.error!.code).toBe('STALE_EXPECTED_VERSION')
    const done = await send(ids.versionId)
    expect(done.body!.data).toMatchObject({ action: 'WITHDRAW', version_id: null, replayed: false })
    expect((await send(ids.versionId)).body!.data.replayed).toBe(true)
    expect(port.documents.find((d) => d.id === ids.documentId)).toMatchObject({ currentVersionId: null, state: 'WITHDRAWN' })
    expect((await send(null, 'wd-00002')).status).toBe(200)
  })

  test('history lists the publications in order and keeps the withdrawn version', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null, 'pub-0001')
    await call(withdraw.POST, { params: { id: ids.documentId }, body: { expected_current_version_id: ids.versionId }, headers: { 'idempotency-key': 'wd-00001' } })
    const body = (await call(history.GET, { params: { id: ids.documentId } })).body!.data
    expect(body.publications.map((p: { action: string }) => p.action)).toEqual(['PUBLISH', 'WITHDRAW'])
    expect(body.versions).toHaveLength(1)
  })
})

describe('reading', () => {
  test('a version is read only after role, state, level and scan verdict', async () => {
    const ids = await approved()
    // the manager reads a draft; another officer does not (not published, not theirs)
    asUser('manager', 'mgr-1')
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).body!.data.url).toContain(ids.key)
    asUser('officer', 'off-2')
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).status).toBe(404)
    asUser('officer', 'off-1')
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).status).toBe(200)

    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null)
    asUser('officer', 'off-2')
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).status).toBe(200)
    store.scans.set(ids.key, 'pending')
    const unscanned = await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })
    expect([unscanned.status, unscanned.body!.error!.code]).toEqual([409, 'SCAN_NOT_CLEAN'])
  })

  test('an officer never sees a SECRET document, not even its name; the manager does', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null)
    await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'SECRET' } })
    asUser('officer', 'off-2')
    expect((await call(catalog.GET)).body!.data).toEqual([])
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).status).toBe(404)
    expect((await call(history.GET, { params: { id: ids.documentId } })).status).toBe(404)
    asUser('manager', 'mgr-1')
    expect((await call(catalog.GET)).body!.data).toHaveLength(1)
  })

  test('the catalogue shows an officer the effective versions and their own drafts, and a manager everything', async () => {
    const published = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(published.documentId, published.versionId, null)
    const draft = await draftBy({ role: 'officer', id: 'off-2' })
    const rows = async (actor: { role: string; id: string }) => { asUser(actor.role, actor.id); return (await call(catalog.GET)).body!.data as { id: string; current_version: unknown; latest_version: unknown }[] }
    expect((await rows({ role: 'officer', id: 'off-3' })).map((r) => r.id)).toEqual([published.documentId])
    expect((await rows({ role: 'officer', id: 'off-2' })).map((r) => r.id).sort()).toEqual([published.documentId, draft.documentId].sort())
    expect(await rows(MANAGER_1)).toHaveLength(2)
    const asOfficer3 = (await rows({ role: 'officer', id: 'off-3' }))[0]
    expect(asOfficer3.latest_version).toBeNull()
    expect(asOfficer3.current_version).toMatchObject({ version_no: 1 })
  })

  test('classification: a manager sets it; lowering needs a reason; an officer cannot', async () => {
    const ids = await approved()
    asUser('officer', 'off-1')
    expect((await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'PUBLIC' } })).status).toBe(403)
    asUser('manager', 'mgr-1')
    const lowering = await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'INTERNAL' } })
    expect([lowering.status, lowering.body!.error!.code]).toEqual([400, 'REASON_REQUIRED'])
    const set = await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'INTERNAL', reason: 'đã soát' } })
    expect(set.body!.data).toMatchObject({ classification: 'INTERNAL', previous_classification: 'CONFIDENTIAL' })
    expect(port.classifications.at(-1)).toMatchObject({ reason: 'đã soát' })
  })
})

describe('adopting a flat file', () => {
  const seedBytes = readFileSync(SEED_PATH)

  test('copies the file into the store (never points at the flat key) and starts as a draft', async () => {
    store.put(SEED_KEY, seedBytes)
    asUser('officer', 'off-1')
    const adopted = await call(adopt.POST, { body: { key: SEED_KEY } })
    expect(adopted.status).toBe(201)
    const data = adopted.body!.data
    expect(store.copies).toEqual([[SEED_KEY, expect.stringMatching(new RegExp(`^para/TC/_store/${data.document_id}/v0001/storage\\.md$`))]])
    const version = port.versions.find((v) => v.id === data.version_id)!
    expect(version).toMatchObject({ storageKey: store.copies[0][1], adoptedFromKey: SEED_KEY, sha256: sha(seedBytes), reviewState: 'DRAFT' })
    expect(port.documents.find((d) => d.id === data.document_id)).toMatchObject({ zone: 'RESOURCES', currentVersionId: null })
    expect(store.objects.has(SEED_KEY)).toBe(true)
  })

  test('a seed template (path and sha256) is INTERNAL; the same path with other content, and any other file, is CONFIDENTIAL', async () => {
    store.put(SEED_KEY, seedBytes)
    asUser('officer', 'off-1')
    expect((await call(adopt.POST, { body: { key: SEED_KEY } })).body!.data.classification).toBe('INTERNAL')

    const edited = 'para/TC/Resources/tea-cultivation-handbook/0b6f6a5e-1111-4222-8333-444455556667-storage.md'
    store.put(edited, `${seedBytes.toString()}\nedited`)
    expect((await call(adopt.POST, { body: { key: edited } })).body!.data.classification).toBe('CONFIDENTIAL')
    const elsewhere = 'para/TC/Resources/other/0b6f6a5e-1111-4222-8333-444455556668-storage.md'
    store.put(elsewhere, seedBytes)
    expect((await call(adopt.POST, { body: { key: elsewhere } })).body!.data.classification).toBe('CONFIDENTIAL')
  })

  test('an existing label becomes the classification and wins over the seed rule', async () => {
    store.put(SEED_KEY, seedBytes)
    labels.set(SEED_KEY, 'SECRET')
    asUser('manager', 'mgr-1')
    expect((await call(adopt.POST, { body: { key: SEED_KEY } })).body!.data.classification).toBe('SECRET')
  })

  test('a file is adopted once; folders, markers, text sidecars, system folders, other cooperatives and _store keys are refused', async () => {
    store.put(SEED_KEY, seedBytes)
    asUser('officer', 'off-1')
    expect((await call(adopt.POST, { body: { key: SEED_KEY } })).status).toBe(201)
    const again = await call(adopt.POST, { body: { key: SEED_KEY } })
    expect([again.status, again.body!.error!.code]).toEqual([409, 'ALREADY_ADOPTED'])

    for (const key of ['para/TC/Areas/', 'para/TC/Areas/.folder', 'para/TC/Areas/a.pdf.txt', 'para/TC/Areas/Journal/p.jpg', 'para/TC/Certificates/c.pdf', 'para/TC/a.md']) {
      store.put(key, 'x')
      expect([key, (await call(adopt.POST, { body: { key } })).status]).toEqual([key, 400])
    }
    for (const key of ['para/LB/Areas/a.md', 'para/TC/_store/d1/v0001/a.md', 'para/TC/%5Fstore/d1/a.md', 'para/TC/Areas/../x']) {
      expect([key, (await call(adopt.POST, { body: { key } })).status]).toEqual([key, 404])
    }
    expect((await call(adopt.POST, { body: { key: 'para/TC/Areas/missing.md' } })).status).toBe(404)
  })

  test('an adopted copy goes through the whole lifecycle and the flat key keeps being the old file', async () => {
    store.put(SEED_KEY, seedBytes)
    asUser('officer', 'off-1')
    const adopted = (await call(adopt.POST, { body: { key: SEED_KEY } })).body!.data
    const ids = { documentId: adopted.document_id as string, versionId: adopted.version_id as string }
    expect((await submitAs(OFFICER, ids)).body!.error!.code).toBe('SCAN_NOT_CLEAN') // the scanner has not seen the copy yet
    store.scans.set(store.copies[0][1], 'clean')
    expect((await submitAs(OFFICER, ids)).status).toBe(200)
    expect((await reviewAs(MANAGER_1, ids)).status).toBe(200)
    asUser('manager', 'mgr-1')
    expect((await publishCall(ids.documentId, ids.versionId, null)).status).toBe(200)
    store.put(SEED_KEY, 'someone overwrote the flat file')
    expect(port.versions.find((v) => v.id === ids.versionId)?.sha256).toBe(sha(seedBytes))
  })
})

describe('closing a space', () => {
  const projectSpace = async () => (await call(spaces.POST, { body: { zone: 'PROJECTS', name: 'Vụ xuân 2027', due_on: '2027-04-30' } })).body!.data

  test('a project needs a due date; an area is never closed; only managers create spaces', async () => {
    expect((await call(spaces.POST, { body: { zone: 'PROJECTS', name: 'Vụ xuân' } })).body!.error!.code).toBe('DUE_DATE_REQUIRED')
    const area = (await call(spaces.POST, { body: { zone: 'AREAS', name: 'Pháp lý' } })).body!.data
    expect((await call(closeSpace.POST, { params: { id: area.id }, body: { decisions: [] } })).body!.error!.code).toBe('ONLY_PROJECTS_CLOSE')
    const duplicate = await call(spaces.POST, { body: { zone: 'AREAS', name: 'Pháp lý' } })
    expect(duplicate.status).toBe(201)
    asUser('officer', 'off-1')
    expect((await call(spaces.POST, { body: { zone: 'AREAS', name: 'x' } })).status).toBe(403)
    expect((await call(spaces.GET)).status).toBe(200)
  })

  test('every open document needs one decision; closing archives them, keeps every version and deletes nothing', async () => {
    const space = await projectSpace()
    asUser('officer', 'off-1')
    const docs = [await call(createDocument.POST, { body: { title: 'A', zone: 'PROJECTS', space_id: space.id } }), await call(createDocument.POST, { body: { title: 'B', zone: 'PROJECTS', space_id: space.id } })]
    const [a, b] = docs.map((d) => d.body!.data.id as string)
    await draftBy(OFFICER, 'plan', { documentId: a })
    asUser('manager', 'mgr-1')

    const missing = await call(closeSpace.POST, { params: { id: space.id }, body: { decisions: [{ document_id: a, decision: 'ARCHIVE' }] } })
    expect([missing.status, missing.body!.error!.code]).toEqual([409, 'DECISION_MISSING'])
    expect(missing.body!.error).toMatchObject({ missing: [b] })
    expect(port.documents.every((d) => d.state === 'ACTIVE')).toBe(true)

    const closed = await call(closeSpace.POST, { params: { id: space.id }, body: { decisions: [{ document_id: a, decision: 'ARCHIVE' }, { document_id: b, decision: 'DISCARD_REQUEST' }], note: 'xong vụ' } })
    expect(closed.status).toBe(200)
    expect(port.documents.map((d) => [d.zone, d.state])).toEqual([['ARCHIVES', 'ARCHIVED'], ['ARCHIVES', 'ARCHIVED']])
    expect(port.versions).toHaveLength(1)
    expect(store.objects.size).toBe(1)
    expect((await call(closeSpace.POST, { params: { id: space.id }, body: { decisions: [] } })).body!.error!.code).toBe('SPACE_CLOSED')
    asUser('officer', 'off-1')
    expect((await call(createDocument.POST, { body: { title: 'C', zone: 'PROJECTS', space_id: space.id } })).body!.error!.code).toBe('SPACE_CLOSED')
    expect((await call(versions.POST, { params: { id: a }, body: { file_name: 'a.md', content_type: 'text/markdown' } })).body!.error!.code).toBe('DOCUMENT_ARCHIVED')
  })

  test('a document must be in the zone of its space, and Resources have no space', async () => {
    const space = await projectSpace()
    expect((await call(createDocument.POST, { body: { title: 'x', zone: 'AREAS', space_id: space.id } })).body!.error!.code).toBe('ZONE_MISMATCH')
    expect((await call(createDocument.POST, { body: { title: 'x', zone: 'RESOURCES', space_id: space.id } })).status).toBe(400)
    expect((await call(createDocument.POST, { body: { title: 'x', zone: 'ARCHIVES' } })).status).toBe(400)
  })
})

describe('the public certificate route and a stored version (the one exception to the fence)', () => {
  const lotWith = (keys: string[]) => mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: keys, htx_profile: { htx_code: 'TC' } })
  const get = (key: string) => certificate.GET(new Request(`http://localhost/api/lot/L1/certificate?key=${encodeURIComponent(key)}`), { params: Promise.resolve({ lot_code: 'L1' }) })

  async function publishedWith(level: 'PUBLIC' | 'INTERNAL') {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: level, reason: 'đã soát nội dung' } })
    await publishCall(ids.documentId, ids.versionId, null)
    return ids
  }

  test('serves a PUBLIC, approved, scanned, effective version that is one of the lot\'s keys', async () => {
    const ids = await publishedWith('PUBLIC')
    lotWith([ids.key])
    const r = await get(ids.key)
    expect(r.status).toBe(302)
  })

  test.each([
    ['not PUBLIC', async () => (await publishedWith('INTERNAL')).key],
    ['not scanned clean', async () => { const ids = await publishedWith('PUBLIC'); store.scans.set(ids.key, 'pending'); return ids.key }],
  ])('refuses a stored version that is %s', async (_name, prepare) => {
    const key = await prepare()
    lotWith([key])
    expect((await get(key)).status).toBe(403)
  })

  test('refuses a stored version that is not a key of the lot, or not the effective version', async () => {
    const ids = await publishedWith('PUBLIC')
    lotWith([])
    expect((await get(ids.key)).status).toBe(403)
    const draft = await draftBy(OFFICER, 'later', { documentId: ids.documentId })
    lotWith([draft.key])
    expect((await get(draft.key)).status).toBe(403)
  })
})

describe('the bytes of a published version cannot change after the upload window (I-1)', () => {
  const overwrite = (key: string) => store.put(key, 'replaced through the old upload policy', 'text/markdown', 'clean')

  test('the version URL answers 409 VERSION_BYTES_CHANGED, and the warning names the document and the number only', async () => {
    const warn = jest.spyOn(require('@/lib/logger').logger, 'warn').mockImplementation(() => undefined)
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null)
    overwrite(ids.key)
    for (const [role, id] of [['manager', 'mgr-1'], ['officer', 'off-2']] as const) {
      asUser(role, id)
      const refused = await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })
      expect([refused.status, refused.body!.error!.code]).toEqual([409, 'VERSION_BYTES_CHANGED'])
    }
    expect(warn).toHaveBeenCalledWith('document version bytes changed', { document_id: ids.documentId, version_no: 1 })
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/quy_trinh|_store/)
    warn.mockRestore()
  })

  test('the public certificate route answers 403 and signs nothing', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await call(classification.PUT, { params: { id: ids.documentId }, method: 'PUT', body: { classification: 'PUBLIC', reason: 'đã soát nội dung' } })
    await publishCall(ids.documentId, ids.versionId, null)
    mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: [ids.key], htx_profile: { htx_code: 'TC' } })
    const get = () => certificate.GET(new Request(`http://localhost/api/lot/L1/certificate?key=${encodeURIComponent(ids.key)}`), { params: Promise.resolve({ lot_code: 'L1' }) })
    expect((await get()).status).toBe(302)
    overwrite(ids.key)
    jest.spyOn(require('@/lib/logger').logger, 'warn').mockImplementation(() => undefined)
    expect((await get()).status).toBe(403)
  })
})

describe('lowering a level is not a one-person act (I-4)', () => {
  const classify = (id: string, body: object) => call(classification.PUT, { params: { id }, method: 'PUT', body })

  test('the author of any version cannot lower the level, with or without a reason; another manager can, with one', async () => {
    const ids = await draftBy(MANAGER_1) // mgr-1 wrote version 1 of this document
    asUser('manager', 'mgr-1')
    expect((await classify(ids.documentId, { classification: 'INTERNAL' })).status).toBe(400) // the reason is asked first
    expect((await classify(ids.documentId, { classification: 'INTERNAL', reason: 'đã soát nội dung' })).body!.error!.code).toBe('SELF_APPROVAL_FORBIDDEN')
    expect(port.documents.find((d) => d.id === ids.documentId)?.classification).toBe('CONFIDENTIAL')
    asUser('manager', 'mgr-2')
    expect((await classify(ids.documentId, { classification: 'INTERNAL', reason: 'đã soát nội dung' })).status).toBe(200)
    expect(port.classifications.at(-1)).toMatchObject({ classification: 'INTERNAL', reason: 'đã soát nội dung' })
  })

  test('raising the level stays open to the author', async () => {
    const ids = await draftBy(MANAGER_1)
    asUser('manager', 'mgr-1')
    expect((await classify(ids.documentId, { classification: 'SECRET' })).status).toBe(200)
  })

  test('a manager who wrote no version can lower on their own', async () => {
    const ids = await draftBy(OFFICER)
    asUser('manager', 'mgr-1')
    expect((await classify(ids.documentId, { classification: 'INTERNAL', reason: 'đã soát nội dung' })).status).toBe(200)
  })
})

describe('adopting never reveals a key the caller could not read (m-9)', () => {
  test('an officer adopting a SECRET-labelled file gets the answer of an unknown key and nothing is copied', async () => {
    const key = 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556690-contract.md'
    store.put(key, 'secret text')
    labels.set(key, 'SECRET')
    asUser('officer', 'off-1')
    const refused = await call(adopt.POST, { body: { key } })
    const unknown = await call(adopt.POST, { body: { key: 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556691-none.md' } })
    expect([refused.status, refused.body]).toEqual([unknown.status, unknown.body])
    expect(store.copies).toEqual([])
    asUser('manager', 'mgr-1')
    expect((await call(adopt.POST, { body: { key } })).body!.data.classification).toBe('SECRET')
  })
})

describe('the catalogue of an officer lists active documents only (m-10)', () => {
  test('an archived document is out for an officer and in for a manager', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    await publishCall(ids.documentId, ids.versionId, null)
    port.documents.find((d) => d.id === ids.documentId)!.state = 'ARCHIVED'
    asUser('officer', 'off-2')
    expect((await call(catalog.GET)).body!.data).toEqual([])
    asUser('manager', 'mgr-1')
    expect((await call(catalog.GET)).body!.data).toHaveLength(1)
  })
})

describe('a document cannot join a closed space (I-8)', () => {
  test('creating in a closed space is 409 SPACE_CLOSED even when the service check was passed first', async () => {
    const space = (await call(spaces.POST, { body: { zone: 'PROJECTS', name: 'Vụ thu', due_on: '2027-04-30' } })).body!.data
    await call(closeSpace.POST, { params: { id: space.id }, body: { decisions: [] } })
    // The repository refuses by itself (FOR SHARE on the active space), whatever the service saw before.
    await expect(port.createDocument({ htxProfileId: 'htx-tc', spaceId: space.id, zone: 'PROJECTS', title: 'x', docKind: 'GENERAL', ownerUserId: 'o', actorId: 'o' })).rejects.toMatchObject({ code: 'SPACE_CLOSED' })
  })
})

describe('nothing is published while the upload policy of the version is still valid (C1, D2)', () => {
  const at = new Date('2026-12-04T10:00:00.000Z')

  test('startVersion writes the application clock value, not a database default', async () => {
    const ids = await approved()
    clock = () => at
    asUser('officer', 'off-2')
    const started = await call(versions.POST, { params: { id: ids.documentId }, body: { file_name: 'v2.md', content_type: 'text/markdown' } })
    expect(started.status).toBe(201)
    expect(port.versions.find((v) => v.id === started.body!.data.version_id)!.createdAt).toEqual(at)
  })

  test('900 s plus a 60 s margin: still refused at 930 s with the time it opens, published at 961 s', async () => {
    const ids = await approved()
    const version = port.versions.find((v) => v.id === ids.versionId)!
    clock = () => at
    version.createdAt = new Date(at.getTime() - 930 * 1000)
    asUser('manager', 'mgr-1')
    const refused = await publishCall(ids.documentId, ids.versionId, null)
    expect([refused.status, refused.body!.error!.code]).toEqual([409, 'UPLOAD_WINDOW_OPEN'])
    expect((refused.body!.error as { opens_at?: string }).opens_at).toBe(new Date(version.createdAt.getTime() + 960 * 1000).toISOString())
    expect(port.publications).toEqual([])
    version.createdAt = new Date(at.getTime() - 961 * 1000)
    expect((await publishCall(ids.documentId, ids.versionId, null)).status).toBe(200)
  })

  test('a version made by adopt has no upload policy and is exempt', async () => {
    const ids = await approved()
    const version = port.versions.find((v) => v.id === ids.versionId)!
    clock = () => new Date(version.createdAt.getTime() + 1000)
    Object.assign(version, { adoptedFromKey: 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556699-old.md' })
    asUser('manager', 'mgr-1')
    expect((await publishCall(ids.documentId, ids.versionId, null)).status).toBe(200)
  })
})

describe('adopting twice (C2)', () => {
  const key = 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556670-plan.md'

  test('the second adopt is 409 ALREADY_ADOPTED and copies nothing', async () => {
    store.put(key, 'plan')
    asUser('officer', 'off-1')
    expect((await call(adopt.POST, { body: { key } })).status).toBe(201)
    expect(store.copies).toHaveLength(1)
    const again = await call(adopt.POST, { body: { key } })
    expect([again.status, again.body!.error!.code]).toEqual([409, 'ALREADY_ADOPTED'])
    expect(store.copies).toHaveLength(1)
  })

  test('when the document it was adopted into is above the caller, the answer is the 404 of an unknown key', async () => {
    store.put(key, 'plan')
    asUser('officer', 'off-1')
    const adopted = await call(adopt.POST, { body: { key } })
    port.documents.find((d) => d.id === adopted.body!.data.document_id)!.classification = 'SECRET'
    const refused = await call(adopt.POST, { body: { key } })
    const unknown = await call(adopt.POST, { body: { key: 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556671-none.md' } })
    expect([refused.status, refused.body]).toEqual([unknown.status, unknown.body])
    expect(store.copies).toHaveLength(1)
  })
})

describe('an officer finds a withdrawn document, and still cannot read its old version (C8)', () => {
  test('the catalogue lists ACTIVE and WITHDRAWN, never ARCHIVED; reading a version needs the document to be ACTIVE', async () => {
    const ids = await approved()
    asUser('manager', 'mgr-1')
    expect((await publishCall(ids.documentId, ids.versionId, null)).status).toBe(200)
    expect((await call(withdraw.POST, { params: { id: ids.documentId }, body: { expected_current_version_id: ids.versionId }, headers: { 'idempotency-key': 'wd-c8-001' } })).status).toBe(200)
    asUser('officer', 'off-2')
    const listed = (await call(catalog.GET)).body!.data
    expect(listed.map((d: { id: string; state: string }) => [d.id, d.state])).toEqual([[ids.documentId, 'WITHDRAWN']])
    expect((await call(versionUrl.GET, { params: { id: ids.documentId, vid: ids.versionId } })).status).toBe(404)
    // a new version can be added to it
    expect((await call(versions.POST, { params: { id: ids.documentId }, body: { file_name: 'v2.md', content_type: 'text/markdown' } })).status).toBe(201)
    port.documents.find((d) => d.id === ids.documentId)!.state = 'ARCHIVED'
    expect((await call(catalog.GET)).body!.data).toEqual([])
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { DocumentRagService } from '@/application/document/document-rag.service'
import type { DocumentLevel } from '@/domain/document/document-classification'
import { ragService } from '@/lib/api/document-lifecycle'
import * as phaseRoute from '@/app/api/documents/rag-phase/route'
import * as approveRoute from '@/app/api/documents/rag-phase/requests/[id]/approve/route'
import { FakeLifecyclePort, FakeObjectStore, FakeRagPhasePort } from '../fixtures/document-lifecycle.fixture'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { htxProfile: { findUnique: jest.fn() }, htxMembership: { upsert: jest.fn() }, $queryRaw: jest.fn() },
}))
jest.mock('@/lib/api/document-lifecycle', () => ({ ...jest.requireActual('@/lib/api/document-lifecycle'), ragService: jest.fn() }))

import { prisma } from '@/infrastructure/db/prisma.client'

const mock = (fn: unknown) => fn as jest.Mock
const IDS: Record<string, string> = { TC: 'htx-tc', LB: 'htx-lb' }

let lifecycle: FakeLifecyclePort
let phases: FakeRagPhasePort
let store: FakeObjectStore
const saved = process.env.DXOS_DOC_LIFECYCLE
afterAll(() => { if (saved === undefined) delete process.env.DXOS_DOC_LIFECYCLE; else process.env.DXOS_DOC_LIFECYCLE = saved })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_DOC_LIFECYCLE = '1'
  lifecycle = new FakeLifecyclePort()
  phases = new FakeRagPhasePort()
  phases.catalog = () => lifecycle.listCatalog('htx-tc')
  store = new FakeObjectStore()
  mock(ragService).mockImplementation(() => new DocumentRagService(phases, lifecycle, store))
  mock(prisma.htxProfile.findUnique).mockImplementation(async ({ where }: { where: { htx_code: string } }) => ({ id: IDS[where.htx_code], htx_code: where.htx_code, name: 'HTX', crop_types: [] }))
  asUser('manager', 'mgr-1')
})

function asUser(role: string, id: string, htxCode = 'TC') { mock(auth).mockResolvedValue({ user: { id, role, htxCode, name: id } }) }

async function call(handler: (req: Request, ctx: never) => Promise<Response>, options: { params?: Record<string, string>; body?: unknown } = {}) {
  const request = new Request('http://localhost/api/documents/rag-phase', { method: options.body === undefined ? 'GET' : 'POST', body: options.body === undefined ? undefined : JSON.stringify(options.body) })
  const response = await handler(request, { params: Promise.resolve(options.params ?? {}) } as never)
  return { status: response.status, body: await response.json().catch(() => null) as { data?: any; error?: { code: string; message: string } } | null }
}

/** A document with an effective version (or without one), in the zone and at the level given. */
async function addDocument(options: { zone?: 'AREAS' | 'RESOURCES' | 'PROJECTS'; level?: DocumentLevel; published?: boolean; aiAllowed?: boolean; htx?: string } = {}) {
  const doc = await lifecycle.createDocument({ htxProfileId: IDS[options.htx ?? 'TC'], spaceId: null, zone: options.zone ?? 'RESOURCES', title: 'Tài liệu', docKind: 'GENERAL', ownerUserId: 'o', actorId: 'o', classification: options.level })
  doc.aiAllowed = options.aiAllowed ?? true
  if (options.published !== false) {
    const version = await lifecycle.createDraftVersion({ htxProfileId: doc.htxProfileId, documentId: doc.id, actorId: 'o', fileName: 'a.md', contentType: 'text/markdown', changeNote: null, createdAt: new Date(), keyOf: (n) => `para/TC/_store/${doc.id}/v${n}/a.md` })
    doc.currentVersionId = version!.id
    store.put(version!.storageKey, `text of ${doc.id}`)
    version!.etag = (await store.stat(version!.storageKey))!.etag
  }
  return doc
}

const request = (to: string) => call(phaseRoute.POST, { body: { to_phase: to } })
const approve = (id: string) => call(approveRoute.POST, { params: { id }, body: {} })

describe('who may touch the phase', () => {
  test.each(['officer', 'accountant', 'farmer'])('%s gets 403 on every phase route', async (role) => {
    asUser(role, 'x-1')
    expect((await call(phaseRoute.GET)).status).toBe(403)
    expect((await request('B')).status).toBe(403)
    expect((await approve('r')).status).toBe(403)
  })

  test('the routes do not exist while the switch is off, and need a sign-in', async () => {
    process.env.DXOS_DOC_LIFECYCLE = ''
    mock(auth).mockResolvedValue(null) // no session at all: still 404, the switch is looked at first
    expect([(await call(phaseRoute.GET)).status, (await request('B')).status, (await approve('r')).status]).toEqual([404, 404, 404])
    expect(auth).not.toHaveBeenCalled()
    expect(prisma.htxProfile.findUnique).not.toHaveBeenCalled()
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
    process.env.DXOS_DOC_LIFECYCLE = '1'
    mock(auth).mockResolvedValue(null)
    expect((await call(phaseRoute.GET)).status).toBe(401)
  })
})

describe('changing the phase', () => {
  test('starts at A, and a request names the difference: entering ids and levels, never anything unlabelled or confidential', async () => {
    const internal = await addDocument({ level: 'INTERNAL' })
    const open = await addDocument({ level: 'PUBLIC', zone: 'AREAS' })
    await addDocument({ level: 'CONFIDENTIAL' })
    await addDocument({ level: 'SECRET' }) // published and AI-allowed, yet never in the difference and it does not stop the step
    await addDocument({}) // no classification: CONFIDENTIAL
    await addDocument({ level: 'INTERNAL', zone: 'PROJECTS' })
    await addDocument({ level: 'INTERNAL', published: false })
    await addDocument({ level: 'INTERNAL', aiAllowed: false })
    await addDocument({ level: 'INTERNAL', htx: 'LB' })
    phases.labelledFlatFiles = 4

    expect((await call(phaseRoute.GET)).body!.data).toMatchObject({ phase: 'A', pending: null, history: [] })
    const asked = await request('B')
    expect(asked.status).toBe(201)
    expect(asked.body!.data).toMatchObject({ from_phase: 'A', to_phase: 'B' })
    const difference = asked.body!.data.difference
    expect(difference.entering.map((e: { id: string }) => e.id).sort()).toEqual([internal.id, open.id].sort())
    expect(difference.entering.every((e: { level: string }) => ['PUBLIC', 'INTERNAL'].includes(e.level))).toBe(true)
    expect(difference).toMatchObject({ leaving: [], legacy_files_entering: 0, legacy_files_leaving: 4 })
  })

  test('a version that is quarantined or not scanned clean after publication does not enter in the difference', async () => {
    const clean = await addDocument({ level: 'PUBLIC' })
    const quarantined = await addDocument({ level: 'PUBLIC' })
    const pending = await addDocument({ level: 'INTERNAL' })
    const key = async (doc: { id: string }) => (await lifecycle.listVersions('htx-tc', doc.id))[0].storageKey
    store.scans.set(await key(quarantined), 'quarantined')
    store.scans.set(await key(pending), 'pending')
    const asked = await request('B')
    expect(asked.status).toBe(201)
    expect(asked.body!.data.difference.entering).toEqual([{ id: clean.id, level: 'PUBLIC' }])
  })

  test('a store that fails while the approval measures leaves the request pending and the phase unchanged (the failure is not read as "not clean")', async () => {
    await addDocument({ level: 'PUBLIC' })
    const asked = await request('B')
    expect(asked.status).toBe(201)
    store.scanStatus = async () => { throw new Error('storage outage') }
    asUser('manager', 'mgr-2')
    const refused = await approve(asked.body!.data.id)
    expect(refused.status).toBe(500) // withErrorHandler: an unhandled Error is a 500 INTERNAL_ERROR; nothing is written
    expect(phases.changes).toHaveLength(0)
    expect(phases.requests[0].status).toBe('PENDING')
    expect((await call(phaseRoute.GET)).body!.data.phase).toBe('A')
  })

  test('the scan lookups of an approval run in small batches, never all at once', async () => {
    for (let i = 0; i < 20; i++) await addDocument({ level: 'PUBLIC' })
    let running = 0
    let most = 0
    store.scanStatus = async () => { running++; most = Math.max(most, running); await new Promise((resolve) => setTimeout(resolve, 2)); running--; return 'clean' }
    expect((await request('B')).body!.data.difference.entering).toHaveLength(20)
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(8)
  })

  test('only one step: A to C is refused, and so is a request to the phase it already is in', async () => {
    const jump = await request('C')
    expect([jump.status, jump.body!.error!.code]).toEqual([409, 'PHASE_STEP_NOT_ALLOWED'])
    expect((await request('A')).status).toBe(409)
    expect((await request('X')).status).toBe(400)
  })

  test('the one who asked never approves, even with a single manager', async () => {
    const asked = await request('B')
    const self = await approve(asked.body!.data.id)
    expect([self.status, self.body!.error!.code]).toEqual([403, 'SELF_APPROVAL_FORBIDDEN'])
    expect(phases.changes).toHaveLength(0)
    expect(await phases.currentPhase('htx-tc')).toBe('A')
  })

  test('another manager approves: the change is recorded with both names, the time and the difference measured again', async () => {
    await addDocument({ level: 'INTERNAL' })
    const asked = await request('B')
    const late = await addDocument({ level: 'PUBLIC' }) // published between the request and the approval
    asUser('manager', 'mgr-2')
    const done = await approve(asked.body!.data.id)
    expect(done.status).toBe(200)
    expect(done.body!.data.difference.entering).toHaveLength(2)
    expect(done.body!.data.difference.entering.map((e: { id: string }) => e.id)).toContain(late.id)
    asUser('manager', 'mgr-1')
    const status = (await call(phaseRoute.GET)).body!.data
    expect(status.phase).toBe('B')
    expect(status.history).toHaveLength(1)
    expect(status.history[0]).toMatchObject({ from_phase: 'A', to_phase: 'B', requested_by_id: 'mgr-1', approved_by_id: 'mgr-2' })
    expect(status.history[0].approved_at).toEqual(expect.any(String))
    expect(phases.requests[0].status).toBe('APPROVED')
  })

  test('an approved request is used once, and a newer request supersedes the older one', async () => {
    const first = await request('B')
    const second = await request('B')
    expect(phases.requests.map((r) => r.status)).toEqual(['SUPERSEDED', 'PENDING'])
    asUser('manager', 'mgr-2')
    expect((await approve(first.body!.data.id)).body!.error!.code).toBe('REQUEST_NOT_PENDING')
    expect((await approve(second.body!.data.id)).status).toBe(200)
    expect((await approve(second.body!.data.id)).body!.error!.code).toBe('REQUEST_NOT_PENDING')
  })

  test('back and forward, one step each: A, B, C, B, A', async () => {
    for (const to of ['B', 'C', 'B', 'A']) {
      asUser('manager', 'mgr-1')
      const asked = await request(to)
      expect([to, asked.status]).toEqual([to, 201])
      asUser('manager', 'mgr-2')
      expect((await approve(asked.body!.data.id)).status).toBe(200)
    }
    expect(phases.changes.map((c) => `${c.fromPhase}${c.toPhase}`)).toEqual(['AB', 'BC', 'CB', 'BA'])
  })

  test('the flat files that phase A reads are counted when the step takes them out, and when it brings them back', async () => {
    phases.labelledFlatFiles = 6
    const seen: Record<string, unknown> = {}
    for (const to of ['B', 'C', 'B', 'A']) {
      asUser('manager', 'mgr-1')
      const asked = await request(to)
      asUser('manager', 'mgr-2')
      seen[`${to}${Object.keys(seen).length}`] = (await approve(asked.body!.data.id)).body!.data.difference
    }
    expect(seen.B0).toMatchObject({ legacy_files_leaving: 6, legacy_files_entering: 0 })
    expect(seen.C1).toMatchObject({ legacy_files_leaving: 0, legacy_files_entering: 0, entering: [], leaving: [] })
    expect(seen.B2).toMatchObject({ legacy_files_leaving: 0, legacy_files_entering: 0 })
    expect(seen.A3).toMatchObject({ legacy_files_entering: 6, legacy_files_leaving: 0 })
  })

  test('a request that went stale (the phase moved) is refused at approval', async () => {
    const toC = async () => { asUser('manager', 'mgr-1'); const a = await request('B'); asUser('manager', 'mgr-2'); await approve(a.body!.data.id) }
    await toC()
    asUser('manager', 'mgr-1')
    const stale = await phases.createRequest({ htxProfileId: 'htx-tc', toPhase: 'B', requestedById: 'mgr-1', difference: { from: 'A', to: 'B', entering: [], leaving: [], legacy_files_entering: 0, legacy_files_leaving: 0 } })
    asUser('manager', 'mgr-2')
    const refused = await approve(stale.id)
    expect([refused.status, refused.body!.error!.code]).toEqual([409, 'PHASE_STEP_NOT_ALLOWED'])
  })

  test('a request of another cooperative is not found', async () => {
    const asked = await request('B')
    asUser('manager', 'other-mgr', 'LB')
    expect((await approve(asked.body!.data.id)).status).toBe(404)
    expect((await call(phaseRoute.GET)).body!.data.pending).toBeNull()
  })
})

describe('what the assistant may read from the catalogue', () => {
  const service = () => new DocumentRagService(phases, lifecycle, store)
  const reader = (role: string) => ({ htxProfileId: 'htx-tc', htxCode: 'TC', role })

  test('the single gate decides for each reader', async () => {
    const internal = await addDocument({ level: 'INTERNAL' })
    const open = await addDocument({ level: 'PUBLIC', zone: 'AREAS' })
    await addDocument({ level: 'CONFIDENTIAL' })
    await addDocument({ level: 'SECRET' })
    await addDocument({})
    await addDocument({ level: 'PUBLIC', zone: 'PROJECTS' })
    const ids = async (role: string, audience: 'local_model' | 'external_model') => (await service().source(reader(role), audience)).managed.map((m) => m.documentId).sort()
    expect(await ids('manager', 'local_model')).toEqual([internal.id, open.id].sort())
    expect(await ids('officer', 'local_model')).toEqual([internal.id, open.id].sort())
    expect(await ids('accountant', 'local_model')).toEqual([open.id])
    expect(await ids('farmer', 'local_model')).toEqual([open.id])
    expect(await ids('manager', 'external_model')).toEqual([open.id])
  })

  test('the phase and the version come with each document; a withdrawn document is out', async () => {
    const doc = await addDocument({ level: 'PUBLIC' })
    const source = await service().source(reader('manager'), 'local_model')
    expect(source.phase).toBe('A')
    expect(source.managed[0]).toMatchObject({ documentId: doc.id, versionNo: 1, fileName: 'a.md' })
    doc.state = 'WITHDRAWN'
    doc.currentVersionId = null
    expect((await service().source(reader('manager'), 'local_model')).managed).toEqual([])
  })

  test('a version whose object was overwritten after publishing is skipped by the assistant, and logged by id and number only', async () => {
    const warn = jest.spyOn(require('@/lib/logger').logger, 'warn').mockImplementation(() => undefined)
    const doc = await addDocument({ level: 'PUBLIC' })
    const key = lifecycle.versions.find((v) => v.documentId === doc.id)!.storageKey
    store.put(key, 'someone replaced the bytes through the old upload policy')
    expect((await service().source(reader('manager'), 'local_model')).managed).toEqual([])
    expect(warn).toHaveBeenCalledWith('RAG skipped a version whose bytes changed', { document_id: doc.id, version_no: 1 })
    expect(JSON.stringify(warn.mock.calls)).not.toContain(key)
    warn.mockRestore()
  })
})

describe('a published document that is not PUBLIC or INTERNAL does not stop a step', () => {
  test('a CONFIDENTIAL or unlabelled published document does not block: it is only out of scope', async () => {
    await addDocument({ level: 'CONFIDENTIAL' })
    await addDocument({})
    expect((await request('B')).status).toBe(201)
  })
})

describe('the step is judged by the levels that enter, read again at approval (C3)', () => {
  const step = async (to: string, by = 'mgr-1', approver = 'mgr-2') => {
    asUser('manager', by); const asked = await request(to)
    asUser('manager', approver)
    return { asked, done: await approve(asked.body!.data.id) }
  }

  test('with a published, AI-allowed SECRET document present, B to A and B to C pass', async () => {
    await addDocument({ level: 'PUBLIC' })
    expect((await step('B')).done.status).toBe(200)
    await addDocument({ level: 'SECRET' })
    expect((await step('C')).done.status).toBe(200)
    expect((await step('B')).done.status).toBe(200)
    expect((await step('A')).done.status).toBe(200)
  })

  test('A to B is refused at approval when an entering document was raised to CONFIDENTIAL after the request, and nothing is written', async () => {
    const doc = await addDocument({ level: 'INTERNAL' })
    asUser('manager', 'mgr-1')
    const asked = await request('B')
    expect(asked.body!.data.difference.entering.map((e: { id: string }) => e.id)).toEqual([doc.id])
    doc.classification = 'CONFIDENTIAL'
    asUser('manager', 'mgr-2')
    const refused = await approve(asked.body!.data.id)
    expect([refused.status, refused.body!.error!.code]).toEqual([409, 'UNLABELLED_WOULD_ENTER'])
    expect(phases.changes).toHaveLength(0)
    expect(phases.requests[0].status).toBe('PENDING')
  })
})

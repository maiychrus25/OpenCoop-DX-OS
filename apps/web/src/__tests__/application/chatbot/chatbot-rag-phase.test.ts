/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ChatbotUseCase } from '@/application/chatbot/ChatbotUseCase'
import { DocumentLifecycleService } from '@/application/document/document-lifecycle.service'
import { DocumentRagService } from '@/application/document/document-rag.service'
import type { DocumentLevel } from '@/domain/document/document-classification'
import type { RagPhase } from '@/domain/document/rag-scope'
import { logger } from '@/lib/logger'
import { FakeLifecyclePort, FakeObjectStore, FakeRagPhasePort } from '../../fixtures/document-lifecycle.fixture'

const create = jest.fn()
const openaiCtor = jest.fn()
jest.mock('openai', () => ({
  __esModule: true,
  default: class {
    static APIError = class extends Error {}
    constructor(opts: unknown) { openaiCtor(opts) }
    chat = { completions: { create: (...a: unknown[]) => create(...a) } }
  },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn() } }))

const env = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...env, GROQ_API_KEY: 'gsk_test', DXOS_EXTERNAL_LLM: '', DXOS_DOC_CLASSIFICATION: '' }
  create.mockResolvedValue((async function* () {})())
})
afterAll(() => { process.env = env })

const R = 'para/TC/Resources/'
const TEXT = 'Thời gian cách ly thuốc trên chè là 7 ngày.'

let lifecycle: FakeLifecyclePort
let phases: FakeRagPhasePort
let objects: Record<string, string>
let objectStore: FakeObjectStore

beforeEach(() => {
  lifecycle = new FakeLifecyclePort()
  phases = new FakeRagPhasePort()
  objectStore = new FakeObjectStore()
  objects = {}
})

/** The bucket: flat keys by prefix as the adapter lists them, and every key readable. */
function storage() {
  const listDocuments = jest.fn(async (prefix: string) => Object.keys(objects)
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
    .map((key) => ({ name: key.slice(prefix.length), size: 10, uploadDate: new Date('2026-11-01'), key, isDir: false })))
  const getDocumentContent = jest.fn(async (key: string) => objects[key] ?? '')
  return { listDocuments, getDocumentContent }
}

async function managed(title: string, level: DocumentLevel | undefined, options: { fileName?: string; versionNo?: number; text?: string; published?: boolean } = {}) {
  const doc = await lifecycle.createDocument({ htxProfileId: 'htx-tc', spaceId: null, zone: 'RESOURCES', title, docKind: 'GENERAL', ownerUserId: 'o', actorId: 'o', classification: level })
  const key = `para/TC/_store/${doc.id}/v0001/${options.fileName ?? 'a.md'}`
  const version = await lifecycle.createDraftVersion({ htxProfileId: 'htx-tc', documentId: doc.id, actorId: 'o', fileName: options.fileName ?? 'a.md', contentType: 'text/markdown', changeNote: null, createdAt: new Date(), keyOf: () => key })
  if (options.versionNo) version!.versionNo = options.versionNo
  if (options.published !== false) doc.currentVersionId = version!.id
  objects[key] = options.text ?? TEXT
  objectStore.put(key, objects[key])
  version!.etag = (await objectStore.stat(key))!.etag
  return { doc, key }
}

async function ask(role: string, phase: RagPhase, labels: Record<string, DocumentLevel> = {}) {
  if (phase !== 'A') phases.changes.push({ id: 'c', htxProfileId: 'htx-tc', seq: 1, fromPhase: 'A', toPhase: phase, requestedById: 'a', approvedById: 'b', approvedAt: new Date(), difference: { from: 'A', to: phase, entering: [], leaving: [], legacy_files_entering: 0, legacy_files_leaving: 0 } })
  const store = storage()
  const service = new DocumentRagService(phases, lifecycle, objectStore)
  const useCase = new ChatbotUseCase(store as never, undefined, undefined, async () => 'tok-1', 'TC', undefined, undefined,
    async (_htx, keys) => new Map(Object.entries(labels).filter(([key]) => keys.includes(key))),
    (audience) => service.source({ htxProfileId: 'htx-tc', htxCode: 'TC', role }, audience))
  await useCase.execute('cách ly thuốc', [], undefined, undefined, 'technical')
  return { prompt: (create.mock.calls[0]?.[0].messages[0].content ?? '') as string, store }
}

describe('the assistant reads by phase', () => {
  test('phase A: the flat files only, and a file without a label never reaches the prompt', async () => {
    objects[`${R}open.md`] = TEXT
    objects[`${R}labelled.md`] = TEXT
    objects[`${R}unlabelled.md`] = TEXT
    await managed('Quy trình', 'PUBLIC', { text: 'Thời gian cách ly thuốc trong sổ quản lý.' })
    const { prompt } = await ask('manager', 'A', { [`${R}open.md`]: 'PUBLIC', [`${R}labelled.md`]: 'INTERNAL' })
    expect(prompt).toContain('open.md')
    expect(prompt).toContain('labelled.md')
    expect(prompt).not.toMatch(/unlabelled\.md|Quy trình/)
    expect(logger.info).toHaveBeenCalledWith('RAG shadow: phase B compared with phase A', { phase: 'A', old_set: 2, new_set: 1, would_enter: 1, would_leave: 2 })
  })

  test('phase B: the effective versions of the catalogue only, with the version in the citation; no flat file, labelled or adopted', async () => {
    objects[`${R}flat.md`] = TEXT
    objects[`${R}adopted.md`] = TEXT
    objects[`${R}nolabel.md`] = TEXT
    phases.adopted.set(`${R}adopted.md`, 'PUBLIC')
    await managed('Quy trình sao chè', 'INTERNAL', { versionNo: 2 })
    await managed('Bản nháp', 'INTERNAL', { published: false })
    await managed('Mật', 'SECRET')
    await managed('Chưa phân loại', undefined)
    const { prompt, store } = await ask('manager', 'B', { [`${R}flat.md`]: 'PUBLIC', [`${R}adopted.md`]: 'PUBLIC' })
    expect(prompt).toContain('[Tài liệu: Quy trình sao chè (bản 2)]')
    expect(prompt).not.toMatch(/flat\.md|adopted\.md|nolabel\.md|Bản nháp|Mật|Chưa phân loại/)
    expect(store.listDocuments).not.toHaveBeenCalled()
    expect(store.getDocumentContent.mock.calls.map(([key]) => key).every((key: string) => key.includes('_store/') && !key.includes('Bản nháp'))).toBe(true)
  })

  /** The flow of a person: adopt (first manager), submit, review (second manager), publish (second manager), through the real service on the fakes. */
  async function adoptFlat(flatKey: string, flatText: string, publish: boolean) {
    const m1 = { userId: 'm1', role: 'manager', htxCode: 'TC', htxProfileId: 'htx-tc' }
    const m2 = { ...m1, userId: 'm2' }
    const service = new DocumentLifecycleService(lifecycle, objectStore, async () => new Map([[flatKey, 'PUBLIC' as DocumentLevel]]))
    objects[flatKey] = flatText
    objectStore.put(flatKey, flatText)
    const adopted = await service.adopt(m1, { key: flatKey })
    const copy = (await lifecycle.listVersions('htx-tc', adopted.document_id))[0]
    objects[copy.storageKey] = flatText // the chatbot's storage fake reads by key
    objectStore.scans.set(copy.storageKey, 'clean') // the scanner has passed the copy
    phases.adopted.set(flatKey, 'PUBLIC') // what the phase repository answers once the copy exists
    await service.submitVersion(m1, adopted.document_id, adopted.version_id)
    await service.reviewVersion(m2, adopted.document_id, adopted.version_id, { decision: 'APPROVED', note: null })
    if (publish) await service.publish(m2, adopted.document_id, { versionId: adopted.version_id, expectedCurrentVersionId: null, note: null, idempotencyKey: 'seed-key-1' })
    objects[flatKey] = 'Tệp phẳng gốc đã bị sửa sau khi nhận: cách ly thuốc 99 ngày.' // the original is never the source in B and C
    return { copy, adopted }
  }

  test('a labelled PUBLIC flat file is read in phase A and not in B or C; adopted, reviewed by another person and published, B and C read the COPY, never the original', async () => {
    const flat = `${R}guide.md`
    const { adopted } = await adoptFlat(flat, 'Thời gian cách ly thuốc: nội dung của bản sao đã công bố.', true)
    expect(await lifecycle.findDocument('htx-tc', adopted.document_id)).toMatchObject({ classification: 'PUBLIC', currentVersionId: adopted.version_id })
    for (const phase of ['B', 'C'] as const) {
      phases.changes = []
      create.mockClear()
      const { prompt, store } = await ask('manager', phase, { [flat]: 'PUBLIC' })
      expect(prompt).toContain('[Tài liệu: guide.md (bản 1)]')
      expect(prompt).toContain('nội dung của bản sao đã công bố')
      expect(prompt).not.toContain('99 ngày')
      expect(store.getDocumentContent.mock.calls.map(([key]) => key).every((key: string) => key.includes('_store/'))).toBe(true)
    }
  })

  test('an adopted copy that is not published yet is not read in B or C, and the flat original is not read either', async () => {
    const flat = `${R}guide.md`
    await adoptFlat(flat, 'Thời gian cách ly thuốc: bản chưa công bố.', false)
    objects[flat] = 'Thời gian cách ly thuốc: tệp phẳng gốc.'
    for (const phase of ['B', 'C'] as const) {
      phases.changes = []
      create.mockClear()
      const { prompt, store } = await ask('manager', phase, { [flat]: 'PUBLIC' })
      expect([phase, /chưa công bố|tệp phẳng gốc|guide\.md/.test(prompt)]).toEqual([phase, false])
      expect(store.listDocuments).not.toHaveBeenCalled()
    }
  })

  test('a version quarantined or not yet scanned after publication is not read in B or C; a clean one is', async () => {
    const { key } = await managed('Quy trình sao chè', 'PUBLIC')
    for (const [verdict, read] of [['clean', true], ['quarantined', false], ['pending', false]] as const) {
      objectStore.scans.set(key, verdict)
      for (const phase of ['B', 'C'] as const) {
        phases.changes = []
        create.mockClear()
        expect([verdict, phase, (await ask('manager', phase)).prompt.includes('Quy trình sao chè')]).toEqual([verdict, phase, read])
      }
    }
  })

  test('with the lifecycle off the flat tree is read as before (labels as the classification switch says) and nothing is logged as a shadow run', async () => {
    objects[`${R}plain.md`] = TEXT
    objects[`${R}other.md`] = TEXT
    const store = storage()
    const useCase = new ChatbotUseCase(store as never, undefined, undefined, async () => 'tok-1', 'TC') // no rag source: the switch is off
    await useCase.execute('cách ly thuốc', [], undefined, undefined, 'technical')
    const prompt = create.mock.calls[0][0].messages[0].content as string
    expect(prompt).toContain('plain.md')
    expect(prompt).toContain('other.md')
    expect(store.listDocuments).toHaveBeenCalled()
    expect(logger.info).not.toHaveBeenCalledWith('RAG shadow: phase B compared with phase A', expect.anything())
  })

  test('a SECRET or CONFIDENTIAL document is never read, in any phase', async () => {
    await managed('Mật', 'SECRET')
    await managed('Kín', 'CONFIDENTIAL')
    objects[`${R}secret.md`] = TEXT
    objects[`${R}confidential.md`] = TEXT
    for (const phase of ['A', 'B', 'C'] as const) {
      phases.changes = []
      create.mockClear()
      const { prompt } = await ask('manager', phase, { [`${R}secret.md`]: 'SECRET', [`${R}confidential.md`]: 'CONFIDENTIAL' })
      expect([phase, /Mật|Kín|secret\.md|confidential\.md/.test(prompt)]).toEqual([phase, false])
    }
  })

  test('phase C: the catalogue only, the flat tree is not even listed', async () => {
    objects[`${R}flat.md`] = TEXT
    await managed('Quy trình sao chè', 'PUBLIC')
    const { prompt, store } = await ask('manager', 'C', { [`${R}flat.md`]: 'PUBLIC' })
    expect(prompt).toContain('Quy trình sao chè (bản 1)')
    expect(prompt).not.toContain('flat.md')
    expect(store.listDocuments).not.toHaveBeenCalled()
  })

  test('an accountant gets PUBLIC only, never INTERNAL, from the catalogue or from the flat files', async () => {
    objects[`${R}internal.md`] = TEXT
    objects[`${R}public.md`] = TEXT
    await managed('Nội bộ', 'INTERNAL')
    await managed('Công khai', 'PUBLIC')
    for (const phase of ['A', 'B', 'C'] as const) {
      create.mockClear()
      phases.changes = []
      const { prompt } = await ask('accountant', phase, { [`${R}internal.md`]: 'INTERNAL', [`${R}public.md`]: 'PUBLIC' })
      expect([phase, /Nội bộ|internal\.md/.test(prompt)]).toEqual([phase, false])
      if (phase !== 'A') expect(prompt).toContain('Công khai')
      if (phase === 'A') expect(prompt).toContain('public.md')
      else expect(prompt).not.toContain('public.md')
    }
  })

  test('an unreadable catalogue means no document passage, not a fallback to the flat tree', async () => {
    objects[`${R}flat.md`] = TEXT
    const store = storage()
    const useCase = new ChatbotUseCase(store as never, undefined, undefined, async () => 'tok-1', 'TC', undefined, undefined,
      async () => new Map([[`${R}flat.md`, 'PUBLIC' as DocumentLevel]]), async () => { throw new Error('database down') })
    await useCase.execute('cách ly thuốc', [], undefined, undefined, 'technical')
    // The failed read is a retrieval failure: no model call at all, so nothing of the flat tree can reach a prompt.
    expect(create).not.toHaveBeenCalled()
    expect(store.getDocumentContent).not.toHaveBeenCalled()
  })
})

describe('the outside model', () => {
  test('with DXOS_EXTERNAL_LLM off nothing goes to Groq, whatever the phase and the labels', async () => {
    objects[`${R}public.md`] = TEXT
    await managed('Công khai', 'PUBLIC')
    for (const phase of ['A', 'B', 'C'] as const) {
      phases.changes = []
      openaiCtor.mockClear()
      await ask('manager', phase, { [`${R}public.md`]: 'PUBLIC' })
      expect(openaiCtor).not.toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://api.groq.com/openai/v1' }))
      expect(openaiCtor).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'tok-1' }))
    }
  })

  test('with it on, the outside model reads PUBLIC alone, from the catalogue in phase B and from the flat files in phase A', async () => {
    process.env.DXOS_EXTERNAL_LLM = 'true'
    objects[`${R}public.md`] = TEXT
    objects[`${R}internal.md`] = TEXT
    await managed('Công khai', 'PUBLIC')
    await managed('Nội bộ', 'INTERNAL')
    const { prompt } = await ask('manager', 'B', { [`${R}public.md`]: 'PUBLIC', [`${R}internal.md`]: 'INTERNAL' })
    expect(openaiCtor).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://api.groq.com/openai/v1' }))
    expect(prompt).toContain('Công khai (bản 1)')
    expect(prompt).not.toMatch(/Nội bộ|internal\.md|public\.md/)
    phases.changes = []
    create.mockClear()
    const phaseA = (await ask('manager', 'A', { [`${R}public.md`]: 'PUBLIC', [`${R}internal.md`]: 'INTERNAL' })).prompt
    expect(phaseA).toContain('public.md')
    expect(phaseA).not.toMatch(/Nội bộ|internal\.md|Công khai/)
  })

  test('a document that opted out of the assistant is never read, in any phase', async () => {
    const { doc } = await managed('Không cho AI', 'PUBLIC')
    doc.aiAllowed = false
    await managed('Cho AI', 'PUBLIC', { text: 'Thời gian cách ly thuốc là 7 ngày.' })
    const { prompt } = await ask('manager', 'C')
    expect(prompt).toContain('Cho AI')
    expect(prompt).not.toContain('Không cho AI')
  })

  test('a front-matter opt-out in a managed text file is honoured too', async () => {
    await managed('Có dấu từ chối', 'PUBLIC', { text: '---\nai: false\n---\nThời gian cách ly thuốc là 7 ngày.' })
    const { prompt } = await ask('manager', 'C')
    expect(prompt).not.toContain('Có dấu từ chối')
  })
})

describe('an adopted flat file is as strict as the stricter of its label and the document (I-2)', () => {
  test.each([['the local model', ''], ['the outside model', 'true']])('flat PUBLIC, adopted, the document raised to CONFIDENTIAL: %s does not read it in phase A', async (_name, external) => {
    process.env.DXOS_EXTERNAL_LLM = external
    objects[`${R}adopted.md`] = TEXT
    phases.adopted.set(`${R}adopted.md`, 'CONFIDENTIAL')
    const { prompt } = await ask('manager', 'A', { [`${R}adopted.md`]: 'PUBLIC' })
    expect(prompt).not.toContain('adopted.md')
  })

  test('the same file with the document still PUBLIC is read, so the rule is the only difference', async () => {
    objects[`${R}adopted.md`] = TEXT
    phases.adopted.set(`${R}adopted.md`, 'PUBLIC')
    expect((await ask('manager', 'A', { [`${R}adopted.md`]: 'PUBLIC' })).prompt).toContain('adopted.md')
  })

  test('with the lifecycle on the system folders are never read, whatever their label; the other folders still are', async () => {
    objects['para/TC/Areas/Journal/photo-note.md'] = TEXT
    objects['para/TC/Areas/Telegram/Disease/report.md'] = TEXT
    objects[`${R}ok.md`] = TEXT
    const labels = { 'para/TC/Areas/Journal/photo-note.md': 'PUBLIC', 'para/TC/Areas/Telegram/Disease/report.md': 'PUBLIC', [`${R}ok.md`]: 'PUBLIC' } as const
    const { prompt } = await ask('manager', 'A', labels)
    expect(prompt).toContain('ok.md')
    expect(prompt).not.toMatch(/photo-note|report\.md/)
  })
})

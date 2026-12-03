/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { documentsTool } from '@/application/telegram/chat/tools/documents'
import { DocumentLifecycleService } from '@/application/document/document-lifecycle.service'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { lifecycleService } from '@/lib/api/document-lifecycle'
import { signableDocumentKeys } from '@/lib/signable-documents'
import { FakeLifecyclePort, FakeObjectStore } from '../../fixtures/document-lifecycle.fixture'

jest.mock('@/infrastructure/storage/minio-document.adapter', () => ({ MinioDocumentAdapter: jest.fn() }))
jest.mock('@/lib/signable-documents', () => ({ signableDocumentKeys: jest.fn() }))
jest.mock('@/lib/api/document-lifecycle', () => ({ lifecycleService: jest.fn() }))

const mock = (fn: unknown) => fn as jest.Mock
const tenant = (role: 'manager' | 'officer', userId = 'u1') => ({ tenant: { userId, role, htxCode: 'TC', htxProfileId: 'htx-tc' }, userName: 'U', householdId: null, telegramUserId: '1', chatId: 1 })
const saved = process.env.DXOS_DOC_LIFECYCLE
afterAll(() => { if (saved === undefined) delete process.env.DXOS_DOC_LIFECYCLE; else process.env.DXOS_DOC_LIFECYCLE = saved })

let port: FakeLifecyclePort

async function addDocument(title: string, level: 'PUBLIC' | 'INTERNAL' | 'SECRET', published = true) {
  const doc = await port.createDocument({ htxProfileId: 'htx-tc', spaceId: null, zone: 'RESOURCES', title, docKind: 'GENERAL', ownerUserId: 'o', actorId: 'o', classification: level })
  const version = await port.createDraftVersion({ htxProfileId: 'htx-tc', documentId: doc.id, actorId: 'o', fileName: 'a.md', contentType: 'text/markdown', changeNote: null, createdAt: new Date(), keyOf: (n) => `para/TC/_store/${doc.id}/v${n}/a.md` })
  if (published) doc.currentVersionId = version!.id
}

beforeEach(() => {
  jest.clearAllMocks()
  port = new FakeLifecyclePort()
  mock(lifecycleService).mockImplementation(() => new DocumentLifecycleService(port, new FakeObjectStore(), async () => new Map()))
  mock(MinioDocumentAdapter).mockImplementation(() => ({
    listDocuments: jest.fn().mockResolvedValue([
      { name: 'Areas', size: 0, uploadDate: new Date(), key: 'para/TC/Areas/', isDir: true },
      { name: 'flat-secret-name.pdf', size: 1, uploadDate: new Date(), key: 'para/TC/flat-secret-name.pdf', isDir: false },
    ]),
  }))
  mock(signableDocumentKeys).mockResolvedValue(new Set(['para/TC/flat-secret-name.pdf']))
})

describe('the documents tool of Telegram', () => {
  test('lifecycle on: folders from the tree, files from the catalogue (effective versions only), the flat file names are not listed', async () => {
    process.env.DXOS_DOC_LIFECYCLE = '1'
    await addDocument('Quy trình sao chè', 'INTERNAL')
    await addDocument('Bản nháp chưa duyệt', 'INTERNAL', false)
    const out = await documentsTool.run(tenant('manager') as never, {}, new Date())
    expect(out.lines[0]).toBe('Areas/')
    expect(out.lines).toHaveLength(2)
    expect(out.lines[1]).toMatch(/^Quy trình sao chè · bản 1 · /)
    expect(out.lines.join('\n')).not.toMatch(/flat-secret-name|Bản nháp/)
    expect(signableDocumentKeys).not.toHaveBeenCalled()
  })

  test('lifecycle on: an officer never sees a SECRET document, a manager does', async () => {
    process.env.DXOS_DOC_LIFECYCLE = '1'
    await addDocument('Hồ sơ mật', 'SECRET')
    await addDocument('Công khai', 'PUBLIC')
    expect((await documentsTool.run(tenant('officer') as never, {}, new Date())).lines.join('\n')).not.toContain('Hồ sơ mật')
    expect((await documentsTool.run(tenant('manager') as never, {}, new Date())).lines.join('\n')).toContain('Hồ sơ mật')
  })

  test('lifecycle off: the flat listing as before, and the catalogue is not read', async () => {
    process.env.DXOS_DOC_LIFECYCLE = ''
    await addDocument('Quy trình sao chè', 'INTERNAL')
    const out = await documentsTool.run(tenant('manager') as never, {}, new Date())
    expect(out.lines[0]).toBe('Areas/')
    expect(out.lines[1]).toMatch(/^flat-secret-name\.pdf · /)
    expect(lifecycleService).not.toHaveBeenCalled()
  })
})

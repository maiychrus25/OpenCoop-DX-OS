/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { prisma } from '@/infrastructure/db/prisma.client'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { MinioStorageAdapter } from '@/infrastructure/storage/minio-storage.adapter'
import * as list from '@/app/api/documents/route'
import * as url from '@/app/api/documents/url/route'
import * as upload from '@/app/api/documents/upload/route'
import * as label from '@/app/api/documents/label/route'
import * as certificate from '@/app/api/lot/[lot_code]/certificate/route'
import { documentsTool } from '@/application/telegram/chat/tools/documents'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    htxProfile: { findUnique: jest.fn() },
    htxMembership: { upsert: jest.fn() },
    lot: { findUnique: jest.fn() },
    documentLabel: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  },
}))
jest.mock('@/infrastructure/storage/minio-document.adapter', () => ({ MinioDocumentAdapter: jest.fn() }))
jest.mock('@/infrastructure/storage/minio-storage.adapter', () => ({ MinioStorageAdapter: jest.fn() }))

const mock = (fn: unknown) => fn as jest.Mock
const storage = { listDocuments: jest.fn(), generateDownloadUrl: jest.fn(), generateUploadPolicy: jest.fn(), statDocument: jest.fn() }
const sign = jest.fn()
const STORE_KEY = 'para/TC/_store/d1/v0001/a.pdf'
const FORMS = ['para/TC/_store/d1/v0001/a.pdf', 'para/TC/%5Fstore/d1/v0001/a.pdf', 'para/TC/_STORE/d1/v0001/a.pdf', 'para/TC//_store/d1/a.pdf', 'para/TC/Areas/../_store/d1/a.pdf', 'para/TC/./_store/d1/a.pdf', 'para/TC/%255Fstore/d1/a.pdf', 'para/TC/%25255Fstore/d1/a.pdf', 'para/TC/Areas/_store\\x/d1/a.pdf', 'para/TC/_store%00/d1/a.pdf', 'para/TC/_store./d1/a.pdf', 'para/TC/_store%20/d1/a.pdf']

const listRequest = (path: string) => new Request(`http://localhost/api/documents?path=${encodeURIComponent(path)}`)
const urlRequest = (key: string) => new Request(`http://localhost/api/documents/url?key=${encodeURIComponent(key)}`)
const uploadRequest = (pathPrefix: string) => new Request('http://localhost/api/documents/upload', { method: 'POST', body: JSON.stringify({ fileName: 'a.pdf', pathPrefix, contentType: 'application/pdf' }) })
const labelRequest = (key: string) => new Request('http://localhost/api/documents/label', { method: 'PUT', body: JSON.stringify({ key, classification: 'INTERNAL' }) })
const certificateRequest = (key: string) => new Request(`http://localhost/api/lot/L1/certificate?key=${encodeURIComponent(key)}`)
const certificateContext = { params: Promise.resolve({ lot_code: 'L1' }) }

const saved = { lifecycle: process.env.DXOS_DOC_LIFECYCLE, classification: process.env.DXOS_DOC_CLASSIFICATION }
afterAll(() => {
  for (const [name, value] of [['DXOS_DOC_LIFECYCLE', saved.lifecycle], ['DXOS_DOC_CLASSIFICATION', saved.classification]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value
  }
})

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_DOC_LIFECYCLE
  delete process.env.DXOS_DOC_CLASSIFICATION
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  mock(auth).mockResolvedValue({ user: { id: 'm1', role: 'manager', htxCode: 'TC', name: 'M' } })
  mock(prisma.htxProfile.findUnique).mockResolvedValue({ id: 'htx-tc', htx_code: 'TC', name: 'HTX TC', crop_types: [] })
  mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: [STORE_KEY], htx_profile: { htx_code: 'TC' } })
  mock(prisma.documentLabel.findMany).mockResolvedValue([])
  mock(MinioDocumentAdapter).mockImplementation(() => storage)
  mock(MinioStorageAdapter).mockImplementation(() => ({ getPresignedUrl: sign }))
  sign.mockResolvedValue('https://signed/cert')
  storage.listDocuments.mockResolvedValue([])
  storage.statDocument.mockResolvedValue({ size: 1 })
  storage.generateDownloadUrl.mockResolvedValue('https://signed')
  storage.generateUploadPolicy.mockImplementation(async (key: string) => ({ url: 'https://signed', fields: { key }, key }))
})

describe('lifecycle on: every old path refuses _store/', () => {
  beforeEach(() => { process.env.DXOS_DOC_LIFECYCLE = '1' })

  test.each(FORMS)('GET /api/documents?path=%s answers 404 and reads nothing', async (key) => {
    expect((await list.GET(listRequest(key.replace(/[^/]+$/, '')), {})).status).toBe(404)
    expect(storage.listDocuments).not.toHaveBeenCalled()
  })

  test.each(FORMS)('GET /api/documents/url?key=%s answers 404 and signs nothing', async (key) => {
    expect((await url.GET(urlRequest(key), {})).status).toBe(404)
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
  })

  test.each(FORMS)('POST /api/documents/upload into %s answers 404 and signs no policy', async (key) => {
    expect((await upload.POST(uploadRequest(key.replace(/[^/]+$/, '')), {})).status).toBe(404)
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })

  test('PUT /api/documents/label refuses a store key', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '1'
    expect((await label.PUT(labelRequest(STORE_KEY), {})).status).toBe(404)
    expect(storage.statDocument).not.toHaveBeenCalled()
  })

  test('the cooperative root lists without the _store/ folder, for manager and for officer', async () => {
    storage.listDocuments.mockResolvedValue([
      { name: '_store', size: 0, uploadDate: new Date(), key: 'para/TC/_store/', isDir: true },
      { name: 'Areas', size: 0, uploadDate: new Date(), key: 'para/TC/Areas/', isDir: true },
    ])
    for (const role of ['manager', 'officer']) {
      mock(auth).mockResolvedValue({ user: { id: 'u', role, htxCode: 'TC', name: 'U' } })
      const body = await (await list.GET(listRequest('para/TC/'), {})).json()
      expect(body.data.documents.map((d: { name: string }) => d.name)).toEqual(['Areas'])
      expect(body.data.count).toBe(1)
    }
  })

  test('the public certificate route does not sign a _store/ key, also when it was attached to the lot, unless it is a published PUBLIC version', async () => {
    mock(prisma.$queryRaw).mockResolvedValue([])
    const response = await certificate.GET(certificateRequest(STORE_KEY), certificateContext)
    expect(response.status).toBe(403)
    expect(sign).not.toHaveBeenCalled()
  })

  test('the Telegram documents tool does not list the _store/ folder', async () => {
    storage.listDocuments.mockResolvedValue([
      { name: '_store', size: 0, uploadDate: new Date(), key: 'para/TC/_store/', isDir: true },
      { name: 'Areas', size: 0, uploadDate: new Date(), key: 'para/TC/Areas/', isDir: true },
    ])
    mock(prisma.$queryRaw).mockResolvedValue([]) // the catalogue is empty; the files of this tool come from it
    const out = await documentsTool.run({ tenant: { userId: 'm1', role: 'manager', htxCode: 'TC', htxProfileId: 'htx-tc' }, userName: 'M', householdId: null, telegramUserId: '1', chatId: 1 }, {}, new Date())
    expect(out.lines).toEqual(['Areas/'])
  })

  test('a key outside _store/ passes as before', async () => {
    expect((await url.GET(urlRequest('para/TC/Areas/a.pdf'), {})).status).toBe(200)
    expect((await list.GET(listRequest('para/TC/Areas/'), {})).status).toBe(200)
    expect((await upload.POST(uploadRequest('para/TC/Areas/'), {})).status).toBe(200)
  })
})

describe('lifecycle off: the old routes behave as before and read nothing more, except that the store prefix stays closed', () => {
  // Decided in fix round 1 (I-3): turning the switch off is the documented rollback, so it must not open para/<htx>/_store/.
  // These expectations changed on purpose: the root `_store/` folder is not listed, and a key under it is 404 (it was listed and signed before).
  test('the exact prefix para/<htx>/_store/ is refused and not listed; any other key is treated as before, with no extra database read', async () => {
    storage.listDocuments.mockResolvedValue([
      { name: '_store', size: 0, uploadDate: new Date('2026-01-01'), key: 'para/TC/_store/', isDir: true },
      { name: 'Areas', size: 0, uploadDate: new Date('2026-01-01'), key: 'para/TC/Areas/', isDir: true },
    ])
    const listed = await list.GET(listRequest('para/TC/'), {})
    expect(listed.status).toBe(200)
    expect((await listed.json()).data.documents.map((d: { key: string }) => d.key)).toEqual(['para/TC/Areas/'])
    expect((await url.GET(urlRequest(STORE_KEY), {})).status).toBe(404)
    expect((await list.GET(listRequest('para/TC/_store/'), {})).status).toBe(404)
    expect((await upload.POST(uploadRequest('para/TC/_store/'), {})).status).toBe(404)
    expect((await url.GET(urlRequest('para/TC/Areas/a.pdf'), {})).status).toBe(200)
    expect((await upload.POST(uploadRequest('para/TC/Areas/'), {})).status).toBe(200)
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
  })

  test('the public certificate route does not sign a key under the store prefix, even when the lot names it', async () => {
    expect((await certificate.GET(certificateRequest(STORE_KEY), certificateContext)).status).toBe(403)
    expect(sign).not.toHaveBeenCalled()
  })

  test('a store-looking segment deeper in the tree is still an ordinary key while the switch is off (the wide check is behind the switch)', async () => {
    expect((await url.GET(urlRequest('para/TC/Areas/_store/a.pdf'), {})).status).toBe(200)
  })
})

describe('lifecycle on, classification off (both defaults): the stricter level still applies to an adopted flat file (B1)', () => {
  const FLAT = 'para/TC/Areas/legal/orig.pdf'
  beforeEach(() => {
    process.env.DXOS_DOC_LIFECYCLE = '1'
    mock(auth).mockResolvedValue({ user: { id: 'o1', role: 'officer', htxCode: 'TC', name: 'O' } })
    storage.listDocuments.mockResolvedValue([
      { name: 'orig.pdf', size: 1, uploadDate: new Date(), key: FLAT, isDir: false },
      { name: 'other.pdf', size: 1, uploadDate: new Date(), key: 'para/TC/Areas/legal/other.pdf', isDir: false },
    ])
    mock(prisma.$queryRaw).mockResolvedValue([{ adopted_from_key: FLAT, classification: 'SECRET' }])
  })

  test('an officer gets no URL for the flat original of a SECRET document, and a key that was not adopted is signed as before', async () => {
    expect((await url.GET(urlRequest(FLAT), {})).status).toBe(403)
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
    expect((await url.GET(urlRequest('para/TC/Areas/legal/other.pdf'), {})).status).toBe(200)
  })

  test('the listing leaves that file out for an officer and keeps it for a manager', async () => {
    const officer = await (await list.GET(listRequest('para/TC/Areas/legal/'), {})).json()
    expect(officer.data.documents.map((d: { name: string }) => d.name)).toEqual(['other.pdf'])
    mock(auth).mockResolvedValue({ user: { id: 'm1', role: 'manager', htxCode: 'TC', name: 'M' } })
    const manager = await (await list.GET(listRequest('para/TC/Areas/legal/'), {})).json()
    expect(manager.data.documents).toHaveLength(2)
  })

  test('the Telegram tool lists no flat file at all (files come from the catalogue)', async () => {
    mock(prisma.$queryRaw).mockResolvedValue([])
    const out = await documentsTool.run({ tenant: { userId: 'o1', role: 'officer', htxCode: 'TC', htxProfileId: 'htx-tc' }, userName: 'O', householdId: null, telegramUserId: '1', chatId: 1 }, {}, new Date())
    expect(out.lines.join('\n')).not.toMatch(/orig\.pdf/)
  })
})

describe('an adopted key takes the document level alone while classification is off (D1)', () => {
  const FLAT = 'para/TC/Areas/cert.pdf'
  const adoptedAs = (classification: string) => mock(prisma.$queryRaw).mockResolvedValue([{ adopted_from_key: FLAT, classification }])
  beforeEach(() => {
    process.env.DXOS_DOC_LIFECYCLE = '1'
    mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: [FLAT], htx_profile: { htx_code: 'TC' } })
  })

  test('document PUBLIC: the old lot key still redirects on the public route', async () => {
    adoptedAs('PUBLIC')
    expect((await certificate.GET(certificateRequest(FLAT), certificateContext)).status).toBe(302)
  })

  test('document SECRET: the public route refuses, and an officer is refused on the URL route', async () => {
    adoptedAs('SECRET')
    expect((await certificate.GET(certificateRequest(FLAT), certificateContext)).status).toBe(403)
    mock(auth).mockResolvedValue({ user: { id: 'o1', role: 'officer', htxCode: 'TC', name: 'O' } })
    expect((await url.GET(urlRequest(FLAT), {})).status).toBe(403)
  })

  test('classification on: the stricter of the two stays, a SECRET flat label with a PUBLIC document is refused', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '1'
    mock(prisma.documentLabel.findMany).mockResolvedValue([{ object_key: FLAT, classification: 'SECRET' }])
    adoptedAs('PUBLIC')
    mock(auth).mockResolvedValue({ user: { id: 'o1', role: 'officer', htxCode: 'TC', name: 'O' } })
    expect((await url.GET(urlRequest(FLAT), {})).status).toBe(403)
  })
})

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
const FORMS = ['para/TC/_store/d1/v0001/a.pdf', 'para/TC/%5Fstore/d1/v0001/a.pdf', 'para/TC/_STORE/d1/v0001/a.pdf', 'para/TC//_store/d1/a.pdf', 'para/TC/Areas/../_store/d1/a.pdf', 'para/TC/./_store/d1/a.pdf']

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

describe('lifecycle off: the old routes behave as before and read nothing more', () => {
  test('a store-looking key is treated like any key of the cooperative: same status, same body, no extra database read', async () => {
    storage.listDocuments.mockResolvedValue([{ name: '_store', size: 0, uploadDate: new Date('2026-01-01'), key: 'para/TC/_store/', isDir: true }])
    const listed = await list.GET(listRequest('para/TC/'), {})
    expect(listed.status).toBe(200)
    expect((await listed.json()).data.documents).toHaveLength(1)
    expect((await url.GET(urlRequest(STORE_KEY), {})).status).toBe(200)
    expect((await upload.POST(uploadRequest('para/TC/Areas/'), {})).status).toBe(200)
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
  })

  test('the public certificate route signs a key attached to the lot', async () => {
    expect((await certificate.GET(certificateRequest(STORE_KEY), certificateContext)).status).toBe(302)
    expect(sign).toHaveBeenCalledWith(STORE_KEY, 3600)
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { prisma } from '@/infrastructure/db/prisma.client'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { ExportQrUseCase } from '@/application/lot/ExportQrUseCase'
import { CreateLotUseCase } from '@/application/lot/CreateLotUseCase'
import { BatchApproveJournalUseCase } from '@/application/journal/BatchApproveJournalUseCase'
import { CreateJournalEntryUseCase } from '@/application/journal/CreateJournalEntryUseCase'
import { ListJournalEntriesUseCase } from '@/application/journal/ListJournalEntriesUseCase'
import { MinioStorageAdapter } from '@/infrastructure/storage/minio-storage.adapter'
import { isInDocumentRoot } from '@/domain/document/document-namespace'
import { localDay } from '@/domain/shared/local-day'
import * as list from '@/app/api/documents/route'
import * as url from '@/app/api/documents/url/route'
import * as upload from '@/app/api/documents/upload/route'
import * as label from '@/app/api/documents/label/route'
import * as exportQr from '@/app/api/lots/[id]/export-qr/route'
import * as lots from '@/app/api/lots/route'
import * as journal from '@/app/api/journal/route'
import * as certificate from '@/app/api/lot/[lot_code]/certificate/route'
import * as certificateFile from '@/app/api/certificates/[id]/file/route'
import * as certificates from '@/app/api/certificates/route'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/auth/core-token', () => ({ getCoreToken: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    htxProfile: { findUnique: jest.fn() },
    htxMembership: { upsert: jest.fn() },
    lot: { findUnique: jest.fn() },
    parcel: { findUnique: jest.fn() },
    htxCertificate: { findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
    documentLabel: { findMany: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/infrastructure/storage/minio-document.adapter', () => ({ MinioDocumentAdapter: jest.fn() }))
jest.mock('@/infrastructure/storage/minio-storage.adapter', () => ({ MinioStorageAdapter: jest.fn() }))
jest.mock('@/application/lot/ExportQrUseCase', () => ({ ExportQrUseCase: jest.fn() }))
jest.mock('@/application/lot/CreateLotUseCase', () => ({ CreateLotUseCase: jest.fn() }))
jest.mock('@/application/journal/CreateJournalEntryUseCase', () => ({ CreateJournalEntryUseCase: jest.fn() }))
jest.mock('@/application/journal/ListJournalEntriesUseCase', () => ({ ListJournalEntriesUseCase: jest.fn() }))

const mock = (fn: unknown) => fn as jest.Mock
const storage = { listDocuments: jest.fn(), generateDownloadUrl: jest.fn(), generateUploadPolicy: jest.fn(), statDocument: jest.fn() }
const exportExecute = jest.fn()
const createExecute = jest.fn()
const journalCreate = jest.fn()
const journalList = jest.fn()
const signCertificate = jest.fn()

const OUTSIDE = ['para/LB/Projects/', 'para/Projects/', 'para/TC/../LB/Projects/', 'para/TC/%2e%2e/LB/', 'other/TC/Projects/', 'para/TCX/Projects/']

const listRequest = (path: string) => new Request(`http://localhost/api/documents?path=${encodeURIComponent(path)}`)
const urlRequest = (key: string) => new Request(`http://localhost/api/documents/url?key=${encodeURIComponent(key)}`)
const uploadRequest = (pathPrefix: string, fileName = 'a.pdf', contentType?: string) =>
  new Request('http://localhost/api/documents/upload', { method: 'POST', body: JSON.stringify({ fileName, pathPrefix, contentType }) })
const post = (body: unknown) => new Request('http://localhost/api/x', { method: 'POST', body: JSON.stringify(body) })
const ctx = { params: Promise.resolve({ id: 'lot-1' }) }
const today = localDay(new Date())
const yesterday = localDay(new Date(Date.now() - 86_400_000))
const FILE = 'para/TC/Certificates/c1-vietgap.pdf'
const labelRequest = (key: string, classification = 'SECRET') => new Request('http://localhost/api/documents/label', {
  method: 'PUT', body: JSON.stringify({ key, classification }),
})
const cert = (o: Record<string, unknown> = {}) => ({
  id: 'c1', htx_profile_id: 'htx-tc', kind: 'VIETGAP', number: 'VG-1', issuer: 'Sở NN&PTNT',
  issued_on: new Date('2026-01-01T00:00:00Z'), expires_on: new Date(`${today}T00:00:00Z`), scope_note: null,
  file_key: FILE, file_name: 'vietgap.pdf', file_mime: 'application/pdf', file_size: 1, revoked_at: null, revoke_reason: null, ...o,
})
const lotBody = (keys: string[]) => ({ crop: 'Chè', harvest_date: '2026-01-01', parcel_ids: ['p1'], certificate_keys: keys })

// Creating a lot from parcels is frozen behind DXOS_LABS (phase 2); these tests exercise that old path.
const labsBefore = process.env.DXOS_LABS
const classificationBefore = process.env.DXOS_DOC_CLASSIFICATION
beforeAll(() => { process.env.DXOS_LABS = '1' })
afterAll(() => { if (labsBefore === undefined) delete process.env.DXOS_LABS; else process.env.DXOS_LABS = labsBefore })
afterEach(() => {
  if (classificationBefore === undefined) delete process.env.DXOS_DOC_CLASSIFICATION
  else process.env.DXOS_DOC_CLASSIFICATION = classificationBefore
})

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_DOC_CLASSIFICATION
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: 'TC', name: 'U' } })
  mock(prisma.htxProfile.findUnique).mockResolvedValue({ id: 'htx-tc', htx_code: 'TC', name: 'HTX TC', crop_types: [] })
  mock(prisma.lot.findUnique).mockResolvedValue({ htx_profile_id: 'htx-tc' })
  mock(prisma.parcel.findUnique).mockResolvedValue({ household: { htx_profile_id: 'htx-tc' } })
  mock(prisma.htxCertificate.findMany).mockResolvedValue([])
  mock(prisma.documentLabel.findMany).mockResolvedValue([])
  mock(MinioDocumentAdapter).mockImplementation(() => storage)
  mock(ExportQrUseCase).mockImplementation(() => ({ execute: exportExecute }))
  mock(CreateLotUseCase).mockImplementation(() => ({ execute: createExecute }))
  mock(CreateJournalEntryUseCase).mockImplementation(() => ({ execute: journalCreate, findExisting: jest.fn().mockResolvedValue(null) }))
  mock(ListJournalEntriesUseCase).mockImplementation(() => ({ execute: journalList }))
  mock(MinioStorageAdapter).mockImplementation(() => ({ getPresignedUrl: signCertificate }))
  signCertificate.mockResolvedValue('https://signed/cert')
  journalCreate.mockResolvedValue({ id: 'e1' })
  storage.listDocuments.mockResolvedValue([])
  storage.statDocument.mockResolvedValue({ size: 1 })
  storage.generateDownloadUrl.mockResolvedValue('https://signed')
  storage.generateUploadPolicy.mockImplementation(async (key: string) => ({ url: 'https://signed', fields: { key }, key }))
  exportExecute.mockResolvedValue({ qr: 'x' })
  createExecute.mockResolvedValue({ id: 'lot-1' })
})

describe('document classification', () => {
  beforeEach(() => { process.env.DXOS_DOC_CLASSIFICATION = '1' })

  test('documents/url refuses a SECRET file to officer but signs it for manager', async () => {
    mock(prisma.documentLabel.findMany).mockResolvedValue([{ object_key: FILE, classification: 'SECRET' }])
    expect((await url.GET(urlRequest(FILE), {})).status).toBe(403)
    expect((await url.GET(urlRequest(`${FILE}.txt`), {})).status).toBe(403)
    expect(prisma.documentLabel.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { htx_code: 'TC', object_key: { in: [FILE] } },
    }))
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()

    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    expect((await url.GET(urlRequest(FILE), {})).status).toBe(200)
  })

  test('url leaves the legacy signing path intact when the classification flag is off', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '0'
    expect((await url.GET(urlRequest(FILE), {})).status).toBe(200)
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    expect(storage.generateDownloadUrl).toHaveBeenCalledWith(FILE, false, 900)
  })

  test('a non-manager gets 403 before checking storage or writing a label', async () => {
    expect((await label.PUT(labelRequest(FILE), {})).status).toBe(403)
    expect(storage.statDocument).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('a manager writes a label and its audit event in the same transaction', async () => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    const tx = { $queryRaw: jest.fn(), $executeRaw: jest.fn().mockResolvedValue(1) }
    tx.$queryRaw.mockResolvedValueOnce([{ level: 'INTERNAL' }]).mockResolvedValueOnce([{ id: 'label-1' }])
    mock(prisma.$transaction).mockImplementation(async (callback) => callback(tx))
    expect((await label.PUT(labelRequest(FILE), {})).status).toBe(200)
    expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual(['TC', FILE])
    expect(tx.$queryRaw.mock.calls[1].slice(1)).toEqual([expect.any(String), 'TC', FILE, 'SECRET', 'u1'])
    expect(tx.$executeRaw.mock.calls[0][0].join('')).toContain('pg_advisory_xact_lock')
    expect(tx.$executeRaw.mock.calls[1][1]).toBe('user:u1')
    expect(tx.$executeRaw.mock.calls[2][0].join('')).toContain("audit.record_event('web', 'document.classification.changed'")
    expect(tx.$executeRaw.mock.calls[2].slice(1)).toEqual(['label-1', JSON.stringify({
      htx_code: 'TC', classification: 'SECRET', previous_classification: 'INTERNAL', label_id: 'label-1',
    })])
    tx.$queryRaw.mockReset().mockResolvedValueOnce([{ level: 'SECRET' }]).mockResolvedValueOnce([])
    expect((await label.PUT(labelRequest(FILE), {})).status).toBe(200)
    expect(tx.$executeRaw).toHaveBeenCalledTimes(4) // three writes of the first change, then only the lock of the unchanged one
  })

  // System folders: their photos are signed by routes that never read a label, so no label may be written on them.
  test.each([
    'para/TC/Archives/Disease_Photos/1700000000-leaf.jpg',
    'para/TC/Areas/Telegram/Disease/leaf.jpg',
  ])('the label route refuses the system folder key %s and writes nothing', async (key) => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    const response = await label.PUT(labelRequest(key), {})
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).toContain('thư mục hệ thống')
    expect(storage.statDocument).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('the label route still accepts a normal key next to the system folders', async () => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    mock(prisma.$transaction).mockImplementation(async (callback) => callback({ $queryRaw: jest.fn().mockResolvedValue([]), $executeRaw: jest.fn() }))
    for (const key of ['para/TC/Archives/contract.pdf', 'para/TC/Areas/Telegram/notes.pdf', 'para/TC/Areas/Journal/2026/p.jpg']) {
      expect((await label.PUT(labelRequest(key), {})).status).toBe(200)
    }
  })

  test('manager writes are gated and constrained to existing source files in the active HTX', async () => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    expect((await label.PUT(labelRequest('para/LB/Projects/a.pdf'), {})).status).toBe(404)
    expect((await label.PUT(labelRequest('para/TC/Projects/'), {})).status).toBe(400)
    expect((await label.PUT(labelRequest(FILE, 'PRIVATE'), {})).status).toBe(400)
    expect(storage.statDocument).not.toHaveBeenCalled()
    storage.statDocument.mockResolvedValue(null)
    expect((await label.PUT(labelRequest(FILE), {})).status).toBe(404)
    process.env.DXOS_DOC_CLASSIFICATION = ''
    expect((await label.PUT(labelRequest(FILE), {})).status).toBe(404)
    expect(storage.statDocument).toHaveBeenCalledTimes(1)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('only a manager gets labels when listing their documents with the flag on', async () => {
    storage.listDocuments.mockResolvedValue([{ key: FILE, uploadDate: new Date(), isDir: false }])
    const req = listRequest('para/TC/Certificates/')
    const officer = await list.GET(req, {})
    expect((await officer.json()).data.documents[0]).not.toHaveProperty('classification')
    // Issue #280: the officer's list reads labels only to hide SECRET names; the level itself is never returned to them.
    expect(prisma.documentLabel.findMany).toHaveBeenCalledTimes(1)

    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'manager', htxCode: 'TC' } })
    mock(prisma.documentLabel.findMany).mockResolvedValue([{ object_key: FILE, classification: 'SECRET' }])
    const manager = await list.GET(req, {})
    expect((await manager.json()).data.documents[0]).toMatchObject({ key: FILE, classification: 'SECRET' })
  })
})

describe('isInDocumentRoot', () => {
  test.each(['para/TC/', 'para/TC', 'para/TC/Projects/', 'para/TC/Archives/a b.pdf'])('accepts %s', (key) => {
    expect(isInDocumentRoot(key, 'TC')).toBe(true)
  })
  test.each([...OUTSIDE, 'para/TC/./x', 'para/TC//x', 'para/TC/a\\b', 'para/TC/x/..'])('refuses %s', (key) => {
    expect(isInDocumentRoot(key, 'TC')).toBe(false)
  })
})

describe('document routes keep a caller inside the namespace of their HTX', () => {
  test.each(OUTSIDE)('list refuses %s', async (path) => {
    expect((await list.GET(listRequest(path), {})).status).toBe(404)
    expect(storage.listDocuments).not.toHaveBeenCalled()
  })
  test.each(OUTSIDE)('url refuses %s', async (key) => {
    expect((await url.GET(urlRequest(key), {})).status).toBe(404)
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
  })
  test.each(OUTSIDE)('upload refuses %s', async (pathPrefix) => {
    expect((await upload.POST(uploadRequest(pathPrefix), {})).status).toBe(404)
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })

  test('list reads the folder of the caller', async () => {
    expect((await list.GET(listRequest('para/TC/Projects/'), {})).status).toBe(200)
    expect(storage.listDocuments).toHaveBeenCalledWith('para/TC/Projects/')
  })
  test('url signs a key of the caller', async () => {
    expect((await url.GET(urlRequest('para/TC/Projects/a.pdf'), {})).status).toBe(200)
    expect(storage.generateDownloadUrl).toHaveBeenCalledWith('para/TC/Projects/a.pdf', false, 900)
  })
  test('upload signs a key inside the PARA folders of the caller', async () => {
    const response = await upload.POST(uploadRequest('para/TC/Areas/'), {})
    expect(response.status).toBe(200)
    expect(storage.generateUploadPolicy).toHaveBeenCalledWith(expect.stringMatching(/^para\/TC\/Areas\/[0-9a-f-]{36}-a\.pdf$/), expect.objectContaining({ expiresIn: 900 }))
  })
  test('upload answers 409 DOCUMENT_EXISTS when the name is already in the folder and signs nothing', async () => {
    storage.listDocuments.mockResolvedValue([{ name: 'a.pdf', isDir: false }])
    const response = await upload.POST(uploadRequest('para/TC/Areas/'), {})
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: { code: 'DOCUMENT_EXISTS' } })
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })
  test('upload answers 400 for a type that can run in a browser and signs nothing', async () => {
    const response = await upload.POST(uploadRequest('para/TC/Areas/', 'a.html', 'text/html'), {})
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: 'DOCUMENT_TYPE_NOT_ALLOWED' } })
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })
  test('upload passes the declared type to the policy', async () => {
    await upload.POST(uploadRequest('para/TC/Areas/', 'a.pdf', 'application/pdf'), {})
    expect(storage.generateUploadPolicy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ contentType: 'application/pdf' }))
  })
  test('upload refuses a folder outside the PARA categories', async () => {
    expect((await upload.POST(uploadRequest('para/TC/Secret/'), {})).status).toBe(400)
  })
  test('upload refuses a file name that walks out of the folder', async () => {
    expect((await upload.POST(uploadRequest('para/TC/Areas/', '..'), {})).status).toBe(400)
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })
  test('a user without an HTX is refused', async () => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: null, name: 'U' } })
    expect((await list.GET(listRequest('para/TC/Projects/'), {})).status).toBe(403)
    expect(storage.listDocuments).not.toHaveBeenCalled()
  })
})

describe('certificate keys stay inside the namespace of the caller', () => {
  test.each(['para/LB/Archives/x.pdf', 'para/TC/../LB/x.pdf', 'para/Archives/x.pdf'])('export-qr refuses %s', async (key) => {
    expect((await exportQr.POST(post({ certificate_keys: ['para/TC/ok.pdf', key] }), ctx)).status).toBe(400)
    expect(exportExecute).not.toHaveBeenCalled()
  })
  test('export-qr accepts keys of the caller', async () => {
    mock(prisma.htxCertificate.findMany).mockResolvedValue([cert({ file_key: 'para/TC/ok.pdf' })])
    expect((await exportQr.POST(post({ certificate_keys: ['para/TC/ok.pdf'] }), ctx)).status).toBe(200)
    expect(exportExecute.mock.calls[0].slice(0, 2)).toEqual(['lot-1', ['para/TC/ok.pdf']])
  })
  test('export-qr passes the HTX code to the use case', async () => {
    await exportQr.POST(post({}), ctx)
    expect(mock(ExportQrUseCase).mock.calls[0][4]).toBe('TC')
  })
  test('creating a lot refuses a certificate key of another HTX', async () => {
    const body = { crop: 'Chè', harvest_date: '2026-01-01', parcel_ids: ['p1'], certificate_keys: ['para/LB/x.pdf'] }
    expect((await lots.POST(post(body), {})).status).toBe(400)
    expect(createExecute).not.toHaveBeenCalled()
  })
})

describe('raw certificate keys must be files of valid certificates of the HTX (02j)', () => {
  const body = async (r: Response) => (await r.json()).error.code
  test('certificate keys that are not a valid registry file of the HTX are refused', async () => {
    mock(prisma.htxCertificate.findMany).mockResolvedValue([cert()])
    const res = await exportQr.POST(post({ certificate_keys: ['para/TC/Projects/x.pdf'] }), ctx)
    expect(res.status).toBe(400)
    expect(await body(res)).toBe('VALIDATION_ERROR')
    expect(exportExecute).not.toHaveBeenCalled()
    expect((await lots.POST(post(lotBody(['para/TC/Projects/x.pdf'])), {})).status).toBe(400)
    expect(createExecute).not.toHaveBeenCalled()
  })
  test('a revoked or expired certificate file key is refused', async () => {
    for (const row of [cert({ revoked_at: new Date() }), cert({ expires_on: new Date(`${yesterday}T00:00:00Z`) })]) {
      mock(prisma.htxCertificate.findMany).mockResolvedValue([row])
      expect((await exportQr.POST(post({ certificate_keys: [FILE] }), ctx)).status).toBe(400)
    }
    expect(exportExecute).not.toHaveBeenCalled()
  })
  test('the file key of a valid certificate is accepted', async () => {
    mock(prisma.htxCertificate.findMany).mockResolvedValue([cert()])
    expect((await exportQr.POST(post({ certificate_keys: [FILE] }), ctx)).status).toBe(200)
    expect(exportExecute.mock.calls[0].slice(0, 2)).toEqual(['lot-1', [FILE]])
    expect(prisma.htxCertificate.findMany).toHaveBeenCalledWith({ where: { htx_profile_id: 'htx-tc' } })
    expect((await lots.POST(post(lotBody([FILE])), {})).status).toBe(201)
  })
  test('export-qr without certificate_keys never queries the registry', async () => {
    expect((await exportQr.POST(post({}), ctx)).status).toBe(200)
    expect((await exportQr.POST(post({ certificate_keys: [] }), ctx)).status).toBe(200)
    expect(prisma.htxCertificate.findMany).not.toHaveBeenCalled()
  })
  test('export-qr requires recent sign-in when DXOS_MONEY_STEP_UP is on', async () => {
    const prev = process.env.DXOS_MONEY_STEP_UP
    process.env.DXOS_MONEY_STEP_UP = '1'
    try {
      mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: 'TC', htxProfileId: 'htx-tc' }, authTime: Math.floor(Date.now() / 1000) - 20 * 60 })
      const stale = await exportQr.POST(post({}), ctx)
      expect(stale.status).toBe(401)
      expect(await body(stale)).toBe('REAUTH_REQUIRED')
      expect(exportExecute).not.toHaveBeenCalled()

      mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: 'TC', htxProfileId: 'htx-tc' }, authTime: Math.floor(Date.now() / 1000) - 5 * 60 })
      expect((await exportQr.POST(post({}), ctx)).status).toBe(200)
    } finally {
      if (prev === undefined) delete process.env.DXOS_MONEY_STEP_UP
      else process.env.DXOS_MONEY_STEP_UP = prev
    }
  })
})

describe('journal photo keys stay inside the namespace of the caller', () => {
  const entry = { parcel_id: 'p1', entry_date: '2026-01-01', activities: [{ activity_type: 'OTHER' }] }
  const listJournal = () => journal.GET(new Request('http://localhost/api/journal'), {})
  const stored = (photo_minio_key: string) => ({ id: 'e1', photo_minio_key, photo_url: photo_minio_key })

  test.each(['para/LB/Archives/x.jpg', 'para/TC/../LB/x.jpg', 'other/x.jpg', ''])('POST refuses the key %p', async (photo_minio_key) => {
    expect((await journal.POST(post({ ...entry, photo_minio_key }), {})).status).toBe(400)
    expect(journalCreate).not.toHaveBeenCalled()
  })
  // Other folders of the HTX hold documents a farmer may not read, and GET /api/journal signs the stored key.
  test.each([
    'para/TC/Projects/contract.pdf',
    'para/TC/Archives/x.jpg',
    'para/TC/Areas/x.jpg',
    'para/TC/Areas/JournalX/x.jpg',
    'para/TC/Areas/Journal/',
    'para/TC/Areas/Journal/2026/',
    'para/TC/Areas/Journal/../Projects/x.pdf',
    'para/LB/Areas/Journal/2026/x.jpg',
  ])('POST refuses the HTX key %p outside the journal photo folder', async (photo_minio_key) => {
    expect((await journal.POST(post({ ...entry, photo_minio_key }), {})).status).toBe(400)
    expect(journalCreate).not.toHaveBeenCalled()
  })
  test('POST stores a journal photo key of the caller', async () => {
    const key = 'para/TC/Areas/Journal/2026/0b0e8f8e-2f4a-4c1e-9d3b-6a1f2e3d4c5b-x.jpg'
    expect((await journal.POST(post({ ...entry, photo_minio_key: key }), {})).status).toBe(201)
    expect(journalCreate.mock.calls[0][0].photo_minio_key).toBe(key)
  })
  test('POST without a photo still works', async () => {
    expect((await journal.POST(post(entry), {})).status).toBe(201)
  })
  test('only a stored journal photo of the caller is signed and the list still loads', async () => {
    const photo = 'para/TC/Areas/Journal/2026/0b0e8f8e-2f4a-4c1e-9d3b-6a1f2e3d4c5b-y.jpg'
    journalList.mockResolvedValue({
      entries: [stored('para/LB/Areas/Journal/2026/x.jpg'), stored('para/TC/Projects/contract.pdf'), stored(photo)],
      total: 3,
    })
    const response = await listJournal()
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data[0].photo_url).toBeNull()
    expect(data[1].photo_url).toBeNull()
    expect(data[2].photo_url).toBe('https://signed')
    expect(storage.generateDownloadUrl.mock.calls).toEqual([[photo, false, 3600]])
  })
  test('a caller without an HTX signs nothing', async () => {
    mock(auth).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: null, name: 'U' } })
    journalList.mockResolvedValue({ entries: [stored('para/undefined/x.jpg')], total: 1 })
    await listJournal()
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
  })
})

describe('the public certificate route signs only keys of the owning HTX', () => {
  const lot = (certificate_keys: string[], htx_code: string | null = 'TC') => ({
    status: 'QR_EXPORTED',
    certificate_keys,
    htx_profile: htx_code ? { htx_code } : null,
  })
  const get = (key: string) =>
    certificate.GET(new Request(`http://localhost/api/lot/L1/certificate?key=${encodeURIComponent(key)}`), { params: Promise.resolve({ lot_code: 'L1' }) })

  test('a stored key of another HTX is refused', async () => {
    mock(prisma.lot.findUnique).mockResolvedValue(lot(['para/LB/x.pdf']))
    expect((await get('para/LB/x.pdf')).status).toBe(403)
    expect(signCertificate).not.toHaveBeenCalled()
  })
  test('a lot without an HTX signs nothing', async () => {
    mock(prisma.lot.findUnique).mockResolvedValue(lot(['para/TC/x.pdf'], null))
    expect((await get('para/TC/x.pdf')).status).toBe(403)
    expect(signCertificate).not.toHaveBeenCalled()
  })
  test('a key of the owning HTX redirects to the signed URL', async () => {
    mock(prisma.lot.findUnique).mockResolvedValue(lot(['para/TC/x.pdf']))
    expect((await get('para/TC/x.pdf')).status).toBe(302)
    expect(signCertificate).toHaveBeenCalledWith('para/TC/x.pdf', 3600)
  })
  test('a legacy key stored before the registry check still redirects, with no registry lookup', async () => {
    mock(prisma.lot.findUnique).mockResolvedValue(lot(['para/TC/Projects/old.pdf']))
    expect((await get('para/TC/Projects/old.pdf')).status).toBe(302)
    expect(signCertificate).toHaveBeenCalledWith('para/TC/Projects/old.pdf', 3600)
    expect(prisma.htxCertificate.findMany).not.toHaveBeenCalled()
  })
})

describe('market reports are one read-only folder shared by every HTX', () => {
  const SHARED = 'para/Archives/Market_Reports/'
  const OUTSIDE_SHARED = [`${SHARED}../x`, 'para/Archives/Market_ReportsX/', `${SHARED}%2e%2e/x`, `${SHARED}/x`, 'para/Archives/']

  test('list accepts the shared folder', async () => {
    expect((await list.GET(listRequest(SHARED), {})).status).toBe(200)
    expect(storage.listDocuments).toHaveBeenCalledWith(SHARED)
  })
  test('url signs a shared report', async () => {
    expect((await url.GET(urlRequest(`${SHARED}a.json`), {})).status).toBe(200)
    expect(storage.generateDownloadUrl).toHaveBeenCalledWith(`${SHARED}a.json`, false, 900)
  })
  test('upload refuses it', async () => {
    expect((await upload.POST(uploadRequest(SHARED), {})).status).toBe(404)
    expect(storage.generateUploadPolicy).not.toHaveBeenCalled()
  })
  test('certificate keys refuse it', async () => {
    expect((await exportQr.POST(post({ certificate_keys: [`${SHARED}a.json`] }), ctx)).status).toBe(400)
    expect(exportExecute).not.toHaveBeenCalled()
  })
  test.each(OUTSIDE_SHARED)('list refuses %s', async (path) => {
    expect((await list.GET(listRequest(path), {})).status).toBe(404)
    expect(storage.listDocuments).not.toHaveBeenCalled()
  })
  test.each(OUTSIDE_SHARED)('url refuses %s', async (key) => {
    expect((await url.GET(urlRequest(key), {})).status).toBe(404)
    expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
  })
})

describe('server-side writers use the namespace of the owning HTX', () => {
  test('batch approval archives journals under the HTX', async () => {
    const journal = {
      batchApprove: jest.fn().mockResolvedValue({ approved: 1, failed: [] }),
      findById: jest.fn().mockResolvedValue({ parcel_id: 'p', entry_date: '2026-01-01', activities: [] }),
    }
    const documents = { uploadDocument: jest.fn().mockResolvedValue(undefined) }
    await new BatchApproveJournalUseCase(journal as never, documents as never).execute(['e1'], 'u1', 'TC')
    expect(documents.uploadDocument.mock.calls[0][0]).toBe('para/TC/Archives/Journals/Records/e1.html')
  })
})

// Issue #280: every route that signs a download URL reads the label when the flag is on, and none reads it when the flag is off.
describe('signing routes apply the document label (issue #280)', () => {
  const PUBLIC_FILE = 'para/TC/Certificates/c1-vietgap.pdf'
  const JOURNAL_PHOTO = 'para/TC/Areas/Journal/2026/0b0e8f8e-2f4a-4c1e-9d3b-6a1f2e3d4c5b-y.jpg'
  const labelled = (object_key: string, classification: string) => mock(prisma.documentLabel.findMany).mockResolvedValue([{ object_key, classification }])
  const as = (role: string) => mock(auth).mockResolvedValue({ user: { id: 'u1', role, htxCode: 'TC', name: 'U' } })
  const lotWith = (keys: string[]) => mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: keys, htx_profile: { htx_code: 'TC' } })
  const getPublic = (key: string) =>
    certificate.GET(new Request(`http://localhost/api/lot/L1/certificate?key=${encodeURIComponent(key)}`), { params: Promise.resolve({ lot_code: 'L1' }) })
  const getFile = () => certificateFile.GET(new Request('http://localhost/api/certificates/c1/file'), { params: Promise.resolve({ id: 'c1' }) })
  const listJournal = () => journal.GET(new Request('http://localhost/api/journal'), {})
  const journalPhoto = () => journalList.mockResolvedValue({ entries: [{ id: 'e1', photo_minio_key: JOURNAL_PHOTO, photo_url: null }], total: 1 })
  const photoUrl = async () => (await (await listJournal()).json()).data[0].photo_url

  beforeEach(() => {
    mock(prisma.htxCertificate.findUnique).mockResolvedValue({ htx_profile_id: 'htx-tc' })
    mock(prisma.htxCertificate.findFirst).mockResolvedValue(cert())
  })

  describe('flag off: nothing changes and no label is read', () => {
    test('public lot certificate, staff certificate file and journal photo are signed although labelled SECRET', async () => {
      labelled(PUBLIC_FILE, 'SECRET')
      lotWith([PUBLIC_FILE])
      expect((await getPublic(PUBLIC_FILE)).status).toBe(302)
      expect((await getFile()).status).toBe(302)
      journalPhoto()
      expect(await photoUrl()).toBe('https://signed')
      expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    })
    test('the officer certificate list keeps every file name and reads no label', async () => {
      mock(prisma.htxCertificate.findMany).mockResolvedValue([cert({ file_name: 'secret-name.pdf' })])
      labelled(PUBLIC_FILE, 'SECRET')
      const body = await (await certificates.GET(new Request('http://localhost/api/certificates'), {})).json()
      expect(body.data[0].file_name).toBe('secret-name.pdf')
      expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    })
    test('the document list keeps every name and reads no label', async () => {
      labelled(PUBLIC_FILE, 'SECRET')
      storage.listDocuments.mockResolvedValue([{ key: PUBLIC_FILE, name: 'c1.pdf', uploadDate: new Date(), isDir: false }])
      const body = await (await list.GET(listRequest('para/TC/Certificates/'), {})).json()
      expect(body.data).toMatchObject({ count: 1 })
      expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    })
  })

  describe('flag on', () => {
    beforeEach(() => { process.env.DXOS_DOC_CLASSIFICATION = '1' })

    test('public route: an unlabelled Certificates/ file is signed, anything above PUBLIC is refused before signing', async () => {
      lotWith([PUBLIC_FILE])
      expect((await getPublic(PUBLIC_FILE)).status).toBe(302)
      for (const level of ['INTERNAL', 'CONFIDENTIAL', 'SECRET']) {
        signCertificate.mockClear()
        labelled(PUBLIC_FILE, level)
        expect((await getPublic(PUBLIC_FILE)).status).toBe(403)
        expect(signCertificate).not.toHaveBeenCalled()
      }
      labelled(PUBLIC_FILE, 'PUBLIC')
      expect((await getPublic(PUBLIC_FILE)).status).toBe(302)
    })
    test('public route: a lot file outside Certificates/ is unlabelled CONFIDENTIAL and is not signed', async () => {
      lotWith(['para/TC/Projects/x.pdf'])
      expect((await getPublic('para/TC/Projects/x.pdf')).status).toBe(403)
      expect(signCertificate).not.toHaveBeenCalled()
    })
    test('staff certificate file: SECRET is refused for the officer, signed for the manager, other levels are signed', async () => {
      labelled(PUBLIC_FILE, 'SECRET')
      expect((await getFile()).status).toBe(403)
      expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
      as('manager')
      expect((await getFile()).status).toBe(302)
      as('officer')
      labelled(PUBLIC_FILE, 'CONFIDENTIAL')
      expect((await getFile()).status).toBe(302)
    })
    test('journal photo: SECRET is not signed for the officer, is for the manager; an unlabelled one is signed', async () => {
      journalPhoto()
      labelled(JOURNAL_PHOTO, 'SECRET')
      expect(await photoUrl()).toBeNull()
      as('manager')
      expect(await photoUrl()).toBe('https://signed')
      as('officer')
      mock(prisma.documentLabel.findMany).mockResolvedValue([])
      expect(await photoUrl()).toBe('https://signed')
    })
    test('the document list leaves a SECRET file out for an officer and keeps folders; the manager still sees it', async () => {
      storage.listDocuments.mockResolvedValue([
        { key: 'para/TC/Certificates/', name: 'Certificates', uploadDate: new Date(), isDir: true },
        { key: PUBLIC_FILE, name: 'secret-name.pdf', uploadDate: new Date(), isDir: false },
        { key: 'para/TC/Certificates/b.pdf', name: 'b.pdf', uploadDate: new Date(), isDir: false },
      ])
      labelled(PUBLIC_FILE, 'SECRET')
      const officer = (await (await list.GET(listRequest('para/TC/Certificates/'), {})).json()).data
      expect(officer.documents.map((d: { name: string }) => d.name)).toEqual(['Certificates', 'b.pdf'])
      expect(officer.count).toBe(2)
      as('manager')
      const manager = (await (await list.GET(listRequest('para/TC/Certificates/'), {})).json()).data
      expect(manager.documents).toHaveLength(3)
    })
    test('the labels are read with the cooperative of the lot on the public route and of the tenant on the file route', async () => {
      const lbKey = 'para/LB/Certificates/x.pdf'
      mock(prisma.lot.findUnique).mockResolvedValue({ status: 'QR_EXPORTED', certificate_keys: [lbKey], htx_profile: { htx_code: 'LB' } })
      expect((await getPublic(lbKey)).status).toBe(302)
      expect(prisma.documentLabel.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { htx_code: 'LB', object_key: { in: [lbKey] } } }))
      expect((await getFile()).status).toBe(302)
      expect(prisma.documentLabel.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { htx_code: 'TC', object_key: { in: [PUBLIC_FILE] } } }))
    })
    test('a failing label read gives no URL on every changed route (fails closed)', async () => {
      mock(prisma.documentLabel.findMany).mockRejectedValue(new Error('db down'))
      const outcome = (call: () => Promise<Response>) => call().then((r) => r.status, () => 'threw')
      lotWith([PUBLIC_FILE])
      expect(['threw', 500]).toContain(await outcome(() => getPublic(PUBLIC_FILE)))
      expect(['threw', 500]).toContain(await outcome(getFile))
      journalPhoto()
      expect(['threw', 500]).toContain(await outcome(listJournal))
      storage.listDocuments.mockResolvedValue([{ key: PUBLIC_FILE, name: 'c1.pdf', uploadDate: new Date(), isDir: false }])
      expect(['threw', 500]).toContain(await outcome(() => list.GET(listRequest('para/TC/Certificates/'), {})))
      expect(['threw', 500]).toContain(await outcome(() => url.GET(urlRequest(PUBLIC_FILE), {})))
      expect(signCertificate).not.toHaveBeenCalled()
      expect(storage.generateDownloadUrl).not.toHaveBeenCalled()
    })
    test('the officer certificate list blanks the file name of a SECRET file and the manager sees it', async () => {
      const open = 'para/TC/Certificates/open.pdf'
      mock(prisma.htxCertificate.findMany).mockResolvedValue([cert({ file_name: 'secret-name.pdf' }), cert({ id: 'c2', file_key: open, file_name: 'open.pdf' })])
      labelled(PUBLIC_FILE, 'SECRET')
      const names = async () => (await (await certificates.GET(new Request('http://localhost/api/certificates'), {})).json()).data.map((c: { file_name: string | null }) => c.file_name)
      expect(await names()).toEqual([null, 'open.pdf'])
      expect(prisma.documentLabel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { htx_code: 'TC', object_key: { in: [PUBLIC_FILE, open] } } }))
      as('manager')
      expect(await names()).toEqual(['secret-name.pdf', 'open.pdf'])
    })
    test('the label route answers in Vietnamese when the file does not exist', async () => {
      as('manager')
      storage.statDocument.mockResolvedValue(null)
      const response = await label.PUT(labelRequest(FILE), {})
      expect(response.status).toBe(404)
      expect(JSON.stringify(await response.json())).toContain('Không tìm thấy tài liệu')
    })
  })
})

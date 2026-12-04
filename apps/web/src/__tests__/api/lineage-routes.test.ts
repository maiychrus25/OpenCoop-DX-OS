/** @jest-environment node */
// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { requireTenant } from '@/lib/api/tenant'
import * as lineage from '@/app/api/lineage/route'
import * as bundle from '@/app/api/lineage/bundle/route'
import * as verifyKey from '@/app/api/public/verify-key/route'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/lineage/PrismaLineageRepository', () => ({
  PrismaLineageRepository: jest.fn(() => ({
    load: async () => ({ parcels: [{ id: 'p1', code: 'TC-A1' }], tickets: [], batches: [], lots: [], order_lines: [], sprays: [] }),
    loadBackward: async (_h: string, code: string) => (code === 'TC-L1'
      ? { lot: { id: 'l1', code: 'TC-L1', batch_ids: [], legacy_links: [] }, batches: [], tickets: [], parcels: [], cycles: [], entries: [], proofs: {} }
      : null),
    lotExists: async () => true,
    auditChainHead: async () => null,
    publicShowNames: async () => false,
  })),
}))
let currentTrace: unknown = { lot_code: 'TC-L1', parcels: [], journal_summaries: [] }
jest.mock('@/infrastructure/db/repositories/prisma-lot-trace-repository', () => ({
  PrismaLotTraceRepository: jest.fn(() => ({ getLotByCode: async () => currentTrace as LotTraceData })),
}))
const mockFindMany = jest.fn()
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { documentLabel: { findMany: (...args: unknown[]) => mockFindMany(...args) } } }))

const env = process.env as Record<string, string | undefined>
const savedEnv = env.NODE_ENV
const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u', role, htxCode: 'TC', htxProfileId: 'h1' })
const get = (handler: (r: Request, c: unknown) => Promise<Response>, qs: string) => handler(new Request(`http://x/?${qs}`), {})
afterEach(() => { if (savedEnv === undefined) delete env.NODE_ENV; else env.NODE_ENV = savedEnv; delete env.DXOS_EVIDENCE_SIGNING_KEY })

describe('GET /api/lineage', () => {
  it.each(['manager', 'officer', 'accountant'])('lets %s run a drill', async role => {
    signIn(role)
    const res = await get(lineage.GET, 'kind=parcel&code=TC-A1')
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ dry_run: true, root: { kind: 'parcel', code: 'TC-A1' } })
  })
  it('refuses a farmer, rejects a bad kind, answers 404 for an unknown code', async () => {
    signIn('farmer')
    expect((await get(lineage.GET, 'kind=parcel&code=TC-A1')).status).toBe(403)
    signIn('manager')
    expect((await get(lineage.GET, 'kind=nope&code=x')).status).toBe(400)
    expect((await get(lineage.GET, 'kind=parcel&code=ZZZ')).status).toBe(404)
  })
})

describe('GET /api/lineage direction=backward', () => {
  it.each(['manager', 'officer', 'accountant'])('lets %s trace a lot back', async role => {
    signIn(role)
    const res = await get(lineage.GET, 'kind=lot&code=TC-L1&direction=backward')
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ lot_code: 'TC-L1', root: { kind: 'lot' }, audit: { total: 1 } })
  })
  it('refuses a farmer, a non-lot kind and an unknown lot; the default stays the forward drill', async () => {
    signIn('farmer')
    expect((await get(lineage.GET, 'kind=lot&code=TC-L1&direction=backward')).status).toBe(403)
    signIn('manager')
    expect((await get(lineage.GET, 'kind=parcel&code=TC-A1&direction=backward')).status).toBe(400)
    expect((await get(lineage.GET, 'kind=lot&code=TC-L1&direction=sideways')).status).toBe(400)
    expect((await get(lineage.GET, 'kind=lot&code=NOPE&direction=backward')).status).toBe(404)
    expect((await get(lineage.GET, 'kind=parcel&code=TC-A1&direction=forward')).status).toBe(200)
  })
})

describe('GET /api/lineage/bundle', () => {
  it('downloads a signed bundle for a manager, not for an accountant', async () => {
    signIn('manager')
    const res = await get(bundle.GET, 'lot=TC-L1')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toContain('evidence-TC-L1.json')
    expect(await res.json()).toMatchObject({ schema: 'opentea.evidence.v1', lot_code: 'TC-L1' })
    signIn('accountant')
    expect((await get(bundle.GET, 'lot=TC-L1')).status).toBe(403)
  })
  describe('document classification (issue #280)', () => {
    const SECRET = 'para/TC/Certificates/secret-name.pdf'
    const OPEN = 'para/TC/Certificates/open.pdf'
    const cert = (file_key: string) => ({ id: file_key, kind: 'VIETGAP', number: '1', issuer: 'x', issued_on: '2026-01-01', expires_on: '2027-01-01', file_key, revoked_at: null })
    const before = process.env.DXOS_DOC_CLASSIFICATION
    beforeEach(() => {
      mockFindMany.mockReset().mockResolvedValue([{ object_key: SECRET, classification: 'SECRET' }])
      currentTrace = { lot_code: 'TC-L1', parcels: [], journal_summaries: [], certificates: [cert(SECRET), cert(OPEN)], certificate_keys: [SECRET, OPEN] }
    })
    afterEach(() => {
      currentTrace = { lot_code: 'TC-L1', parcels: [], journal_summaries: [] }
      if (before === undefined) delete process.env.DXOS_DOC_CLASSIFICATION; else process.env.DXOS_DOC_CLASSIFICATION = before
    })

    it('flag on: the route uses the public audience, so the bundle holds only the PUBLIC certificate and counts the withheld one', async () => {
      process.env.DXOS_DOC_CLASSIFICATION = '1'
      signIn('manager')
      const body = await (await get(bundle.GET, 'lot=TC-L1')).json()
      expect(body.trace.certificates.map((c: { file_key: string }) => c.file_key)).toEqual([OPEN])
      expect(body.trace.certificate_keys).toEqual([OPEN])
      expect(body.trace.certificates_withheld).toBe(1)
      expect(JSON.stringify(body)).not.toContain('secret-name')
    })

    it('flag off: both certificates stay and there is no count', async () => {
      delete process.env.DXOS_DOC_CLASSIFICATION
      signIn('manager')
      const body = await (await get(bundle.GET, 'lot=TC-L1')).json()
      expect(body.trace.certificates).toHaveLength(2)
      expect(body.trace).not.toHaveProperty('certificates_withheld')
      expect(mockFindMany).not.toHaveBeenCalled()
    })
  })
  it('answers 503 in production without a key, and the public key route answers 404', async () => {
    signIn('officer')
    env.NODE_ENV = 'production'
    const res = await get(bundle.GET, 'lot=TC-L1')
    expect(res.status).toBe(503)
    expect((await res.json()).error.message).toBe('Chưa cấu hình khoá ký bằng chứng')
    expect((await verifyKey.GET()).status).toBe(404)
  })
  it('serves the public key outside production', async () => {
    const res = await verifyKey.GET()
    expect((await res.json()).public_key_spki_pem).toContain('BEGIN PUBLIC KEY')
  })
})

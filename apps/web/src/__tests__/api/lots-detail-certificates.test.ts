/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { prisma } from '@/infrastructure/db/prisma.client'
import * as lot from '@/app/api/lots/[id]/route'
import { signableTrace } from '@/lib/signable-documents'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'

const SECRET = 'para/TC/Certificates/secret-name.pdf'
const OPEN = 'para/TC/Certificates/open.pdf'
const cert = (file_key: string) => ({ id: file_key, kind: 'VIETGAP', number: '1', issuer: 'x', issued_on: '2026-01-01', expires_on: '2027-01-01', file_key, revoked_at: null })
const trace = () => ({ lot_code: 'L-1', certificates: [cert(SECRET), cert(OPEN)], certificate_keys: [SECRET, OPEN] }) as unknown as LotTraceData

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { documentLabel: { findMany: jest.fn() }, $queryRaw: jest.fn() } }))
jest.mock('@/infrastructure/core/core-gateway.client', () => ({ CoreGatewayClient: jest.fn() }))
jest.mock('@/infrastructure/core/gateway-lot-reader', () => ({
  GatewayLotReader: jest.fn(() => ({ findById: jest.fn().mockResolvedValue({ id: 'l1', lot_code: 'L-1' }) })),
}))
jest.mock('@/infrastructure/db/repositories/prisma-lot-trace-repository', () => ({
  PrismaLotTraceRepository: jest.fn(() => ({ getLotByCode: jest.fn(async () => trace()) })),
}))

const mock = (fn: unknown) => fn as jest.Mock
const as = (role: string) => mock(auth).mockResolvedValue({ user: { id: 'u1', role, htxCode: 'TC', name: 'U' } })
const detail = async () => (await (await lot.GET(new Request('http://localhost/api/lots/l1'), { params: Promise.resolve({ id: 'l1' }) })).json()).data.trace
const before = process.env.DXOS_DOC_CLASSIFICATION
const beforeLifecycle = process.env.DXOS_DOC_LIFECYCLE

beforeEach(() => {
  jest.clearAllMocks()
  mock(prisma.documentLabel.findMany).mockResolvedValue([{ object_key: SECRET, classification: 'SECRET' }])
})
afterEach(() => {
  if (before === undefined) delete process.env.DXOS_DOC_CLASSIFICATION; else process.env.DXOS_DOC_CLASSIFICATION = before
  if (beforeLifecycle === undefined) delete process.env.DXOS_DOC_LIFECYCLE; else process.env.DXOS_DOC_LIFECYCLE = beforeLifecycle
})

describe('GET /api/lots/[id] and the certificates of its trace (issue #280)', () => {
  test('flag off: officer and manager get the trace as it is and no label is read', async () => {
    delete process.env.DXOS_DOC_CLASSIFICATION
    delete process.env.DXOS_DOC_LIFECYCLE // both off: nothing is read, the adopted levels included
    for (const role of ['officer', 'manager']) {
      as(role)
      expect(await detail()).toEqual(JSON.parse(JSON.stringify(trace())))
    }
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
  })

  test('flag on: the officer gets no SECRET certificate key or name, the manager gets everything', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '1'
    as('officer')
    const officer = await detail()
    expect(officer.certificates.map((c: { file_key: string }) => c.file_key)).toEqual([OPEN])
    expect(officer.certificate_keys).toEqual([OPEN])
    expect(JSON.stringify(officer)).not.toContain('secret-name')
    expect(officer.certificates_withheld).toBe(1)
    expect(prisma.documentLabel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { htx_code: 'TC', object_key: { in: [SECRET, OPEN] } } }))
    as('manager')
    const manager = await detail()
    expect(manager.certificates).toHaveLength(2)
    expect(manager.certificate_keys).toEqual([SECRET, OPEN])
    expect(manager).not.toHaveProperty('certificates_withheld')
  })
})

describe('signableTrace', () => {
  test('a trace without certificate_keys is treated as an empty list and without certificates stays without them', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '1'
    const bare = { lot_code: 'L-1' } as unknown as LotTraceData
    expect(await signableTrace(bare, 'TC', 'public')).toEqual({ lot_code: 'L-1', certificate_keys: [] })
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
  })

  test('flag off returns the very same object and reads nothing', async () => {
    delete process.env.DXOS_DOC_CLASSIFICATION
    delete process.env.DXOS_DOC_LIFECYCLE // both off
    const t = trace()
    expect(await signableTrace(t, 'TC', 'public')).toBe(t)
    expect(prisma.documentLabel.findMany).not.toHaveBeenCalled()
    expect(prisma.$queryRaw).not.toHaveBeenCalled()
  })

  test('no cooperative code keeps no certificate when the flag is on', async () => {
    process.env.DXOS_DOC_CLASSIFICATION = '1'
    const out = await signableTrace(trace(), undefined, 'member')
    expect(out.certificates).toEqual([])
    expect(out.certificate_keys).toEqual([])
  })
})

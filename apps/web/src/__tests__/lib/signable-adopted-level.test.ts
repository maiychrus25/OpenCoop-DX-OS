/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { signableDocumentKeys } from '@/lib/signable-documents'
import { loadAdoptedLevels } from '@/infrastructure/db/document/PrismaDocumentLifecycleRepository'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'

jest.mock('@/infrastructure/db/document/PrismaDocumentLifecycleRepository', () => ({ loadAdoptedLevels: jest.fn() }))
jest.mock('@/infrastructure/db/document/PrismaDocumentLabelRepository', () => ({ loadDocumentLabels: jest.fn() }))

const KEY = 'para/TC/Areas/legal/0b6f6a5e-1111-4222-8333-444455556692-contract.md'
const saved = { c: process.env.DXOS_DOC_CLASSIFICATION, l: process.env.DXOS_DOC_LIFECYCLE }
afterAll(() => {
  for (const [name, value] of [['DXOS_DOC_CLASSIFICATION', saved.c], ['DXOS_DOC_LIFECYCLE', saved.l]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value }
})
beforeEach(() => { process.env.DXOS_DOC_CLASSIFICATION = '1'; process.env.DXOS_DOC_LIFECYCLE = '1' })

const sign = async (label: string | undefined, adopted: string | undefined, audience: 'member' | 'manager') => {
  ;(loadDocumentLabels as jest.Mock).mockResolvedValue(new Map(label ? [[KEY, label]] : []))
  ;(loadAdoptedLevels as jest.Mock).mockResolvedValue(new Map(adopted ? [[KEY, adopted]] : []))
  return (await signableDocumentKeys('TC', [KEY], audience)).has(KEY)
}

describe('signing an adopted flat file (I-2)', () => {
  test('flat SECRET, adopted, the document lowered to INTERNAL: an officer still cannot sign the flat key, a manager can', async () => {
    expect(await sign('SECRET', 'INTERNAL', 'member')).toBe(false)
    expect(await sign('SECRET', 'INTERNAL', 'manager')).toBe(true)
  })
  test('flat PUBLIC, adopted, the document raised to SECRET: the flat key is closed to an officer too', async () => {
    expect(await sign('PUBLIC', 'SECRET', 'member')).toBe(false)
  })
  test('without adoption the label alone decides, as before; unlabelled stays CONFIDENTIAL', async () => {
    expect(await sign('INTERNAL', undefined, 'member')).toBe(true)
    expect(await sign(undefined, undefined, 'member')).toBe(true) // CONFIDENTIAL is within an officer's reach
    expect(await sign('SECRET', undefined, 'member')).toBe(false)
  })
})

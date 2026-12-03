/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { assertNotStoreKey, hasStoreSegment, isDocumentStaff, safeFileName, storeKey, zoneOfKey } from '@/domain/document/document-lifecycle'
import { effectiveDocumentLevel } from '@/domain/document/effective-level'
import { assertInDocumentRoot, assertReadableDocument, isInDocumentRoot } from '@/domain/document/document-namespace'
import { decidePublication, publishProblem, reviewProblem, submitProblem } from '@/domain/document/publication-rules'

const before = process.env.DXOS_DOC_LIFECYCLE
afterEach(() => { if (before === undefined) delete process.env.DXOS_DOC_LIFECYCLE; else process.env.DXOS_DOC_LIFECYCLE = before })

const STORE_FORMS = [
  'para/TC/_store/', 'para/TC/_store/d1/v0001/a.pdf', 'para/TC/%5Fstore/d1/v0001/a.pdf', 'para/TC/%5fSTORE/d1', 'para/TC/%255Fstore/d1',
  'para/TC/_STORE/d1', 'para/TC/_Store', 'para/TC//_store/d1', 'para/TC/./_store/d1', 'para/TC/Areas/../_store/d1', 'para/TC/_store', 'para/TC\\_store\\d1',
  'para/TC/%255Fstore/d1', 'para/TC/%25255Fstore/d1', 'para/TC/_store./d1', 'para/TC/_store%00/d1', 'para/TC/_store%20/d1',
]

describe('the _store/ fence', () => {
  test.each(STORE_FORMS)('%s is a store key', (key) => expect(hasStoreSegment(key)).toBe(true))

  test.each(['para/TC/Areas/store.pdf', 'para/TC/Areas/my_store/a.pdf', 'para/TC/Areas/_stored/a.pdf', 'para/TC/Areas/a_store', 'para/TC/'])(
    '%s is not', (key) => expect(hasStoreSegment(key)).toBe(false))

  test('a malformed percent sequence does not hide a plain store segment', () => {
    expect(hasStoreSegment('para/TC/100%/_store/a')).toBe(true)
    expect(hasStoreSegment('para/TC/100%/a')).toBe(false)
  })

  test('assertNotStoreKey answers the 404 of an unknown document', () => {
    expect(() => assertNotStoreKey('para/TC/_store/x')).toThrow('Document not found')
    expect(() => assertNotStoreKey('para/TC/Areas/x')).not.toThrow()
  })

  // Changed on purpose in fix round 1 (I-3): the exact prefix para/<htx>/_store/ is refused with the switch off too, because turning it
  // off is the rollback. Every other form is judged as before (an upload only accepts the four PARA folders, so nothing else sits there).
  test('with the switch off the exact store prefix is refused and every other key is judged as before', () => {
    delete process.env.DXOS_DOC_LIFECYCLE
    for (const key of STORE_FORMS.filter((k) => !/[%.\\]|\/\/|_Store/.test(k))) expect([key, isInDocumentRoot(key, 'TC')]).toEqual([key, !/^para\/TC\/_store(\/|$)/.test(key)])
    expect(() => assertReadableDocument('para/TC/_store/d1/v0001/a.pdf', 'TC')).toThrow('Document not found')
    expect(isInDocumentRoot('para/TC/Areas/_store/a.pdf', 'TC')).toBe(true)
  })

  test.each(['1', 'true', 'TRUE'])('with the switch %s every guard refuses every form, in the root and in the market reports', (value) => {
    process.env.DXOS_DOC_LIFECYCLE = value
    for (const key of STORE_FORMS) {
      expect(isInDocumentRoot(key, 'TC')).toBe(false)
      expect(() => assertInDocumentRoot(key, 'TC')).toThrow('Document not found')
      expect(() => assertReadableDocument(key, 'TC')).toThrow('Document not found')
    }
    expect(() => assertReadableDocument('para/Archives/Market_Reports/_store/a', 'TC')).toThrow('Document not found')
    expect(isInDocumentRoot('para/TC/Areas/a.pdf', 'TC')).toBe(true)
    expect(() => assertReadableDocument('para/Archives/Market_Reports/a.pdf', 'TC')).not.toThrow()
  })

  test.each(['', '0', 'yes', 'on'])('the value %p leaves the switch off', (value) => {
    process.env.DXOS_DOC_LIFECYCLE = value
    expect(isInDocumentRoot('para/TC/Areas/_store/d1/a.pdf', 'TC')).toBe(true)
    expect(isInDocumentRoot('para/TC/_store/d1/a.pdf', 'TC')).toBe(false) // the exact prefix is closed whatever the value
  })
})

describe('keys and zones', () => {
  test('a version key is new for every version and sits inside the cooperative root, outside the four folders', () => {
    expect(storeKey('TC', 'd1', 1, 'a.pdf')).toBe('para/TC/_store/d1/v0001/a.pdf')
    expect(storeKey('TC', 'd1', 12, 'a.pdf')).not.toBe(storeKey('TC', 'd1', 1, 'a.pdf'))
    expect(zoneOfKey(storeKey('TC', 'd1', 1, 'a.pdf'), 'TC')).toBeNull()
  })

  test('a file name is made safe as the last segment', () => {
    expect(safeFileName('../../etc/passwd')).not.toContain('/')
    expect(safeFileName('..hidden.pdf').startsWith('.')).toBe(false)
    expect(safeFileName('Quy trình.pdf')).toBe('Quy_tr_nh.pdf')
    expect(safeFileName('')).toBe('file')
  })

  test.each([
    ['para/TC/Projects/a.md', 'PROJECTS'], ['para/TC/Areas/Law/a.md', 'AREAS'], ['para/TC/Resources/a.md', 'RESOURCES'], ['para/TC/Archives/a.md', 'ARCHIVES'],
    ['para/TC/Areas/Journal/p.jpg', null], ['para/TC/Areas/Telegram/Disease/p.jpg', null], ['para/TC/Certificates/c.pdf', null],
    ['para/TC/Archives/Journals/j.jpg', null], ['para/TC/Archives/Disease_Photos/p.jpg', null], ['para/TC/Archives/disease-report-1/p.jpg', null],
    ['para/LB/Areas/a.md', null], ['para/TC/Areas', null], ['para/TC/Other/a.md', null],
  ])('%s is in zone %s', (key, zone) => expect(zoneOfKey(key, 'TC')).toBe(zone))

  test('only officer and manager are staff of the lifecycle', () => {
    expect(['officer', 'manager'].every(isDocumentStaff)).toBe(true)
    expect(['accountant', 'farmer', 'platform_admin', ''].some(isDocumentStaff)).toBe(false)
  })
})

describe('the one rule for the level of a document', () => {
  test('a managed document uses its own classification and defaults to CONFIDENTIAL', () => {
    expect(effectiveDocumentLevel({ managed: true, classification: 'INTERNAL' })).toBe('INTERNAL')
    expect(effectiveDocumentLevel({ managed: true, classification: null })).toBe('CONFIDENTIAL')
    expect(effectiveDocumentLevel({ managed: true, classification: undefined })).toBe('CONFIDENTIAL')
  })

  test('a file that is not managed keeps its label, and no label is CONFIDENTIAL (a certificate default is PUBLIC)', () => {
    expect(effectiveDocumentLevel({ managed: false, key: 'para/TC/Areas/a.md', label: 'PUBLIC' })).toBe('PUBLIC')
    expect(effectiveDocumentLevel({ managed: false, key: 'para/TC/Areas/a.md' })).toBe('CONFIDENTIAL')
    expect(effectiveDocumentLevel({ managed: false, key: 'para/TC/Certificates/c.pdf' })).toBe('PUBLIC')
    // a label on the managed side never leaks into a managed subject
    expect(effectiveDocumentLevel({ managed: true, classification: null })).toBe('CONFIDENTIAL')
  })
})

describe('review and publication rules', () => {
  const version = (o: Record<string, unknown> = {}) => ({ reviewState: 'SUBMITTED' as const, createdById: 'officer-1', sha256: 'a'.repeat(64), ...o })

  test('only the author submits, a draft, once hashed', () => {
    expect(submitProblem(version({ reviewState: 'DRAFT' }), 'officer-1')).toBeNull()
    expect(submitProblem(version({ reviewState: 'DRAFT' }), 'manager-1')).toBe('NOT_AUTHOR')
    expect(submitProblem(version({ reviewState: 'SUBMITTED' }), 'officer-1')).toBe('NOT_DRAFT')
    expect(submitProblem(version({ reviewState: 'REJECTED' }), 'officer-1')).toBe('NOT_DRAFT')
    expect(submitProblem(version({ reviewState: 'DRAFT', sha256: null }), 'officer-1')).toBe('NOT_COMPLETED')
  })

  test('the author never reviews, also a manager who is the only manager', () => {
    expect(reviewProblem(version(), 'manager-1')).toBeNull()
    expect(reviewProblem(version({ createdById: 'manager-1' }), 'manager-1')).toBe('SELF_REVIEW')
    expect(reviewProblem(version({ reviewState: 'DRAFT' }), 'manager-1')).toBe('NOT_SUBMITTED')
  })

  test('the author never publishes; only an approved, non-secret version is published', () => {
    const approved = version({ reviewState: 'APPROVED' })
    expect(publishProblem(approved, 'manager-1', 'INTERNAL')).toBeNull()
    expect(publishProblem(approved, 'officer-1', 'INTERNAL')).toBe('SELF_PUBLISH')
    expect(publishProblem(version(), 'manager-1', 'INTERNAL')).toBe('NOT_APPROVED')
    expect(publishProblem(approved, 'manager-1', 'SECRET')).toBe('NOT_PUBLISHABLE')
  })

  test('the key is looked up before the precondition (design 4.5 step 2)', () => {
    const base = { requestHash: 'h1', expectedCurrentVersionId: 'v1', actualCurrentVersionId: 'v2' }
    expect(decidePublication({ ...base, existing: { requestHash: 'h1' } })).toBe('replay')
    expect(decidePublication({ ...base, existing: { requestHash: 'h2' } })).toBe('key_reused')
    expect(decidePublication({ ...base, existing: null })).toBe('stale')
    expect(decidePublication({ ...base, actualCurrentVersionId: 'v1', existing: null })).toBe('apply')
    expect(decidePublication({ ...base, expectedCurrentVersionId: null, actualCurrentVersionId: null, existing: null })).toBe('apply')
  })
})

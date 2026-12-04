// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { datasetLevel, normalizeDocumentSensitivity, type TenantExportRecord } from '@/domain/export/tenant-export-bundle'
import { planSubjectExport, RELEASE_RESTRICTED_TO_SUBJECT } from '@/domain/governance/subject-export'

const HTX = 'htx-a'
const row = (id: string, dataset: string, extra: Partial<TenantExportRecord> = {}): TenantExportRecord => ({ id, htxProfileId: HTX, dataset, ...extra })
const plan = (records: TenantExportRecord[]) => planSubjectExport({ requestId: 'req-1', htxId: HTX, exportedAt: new Date('2026-12-01T00:00:00Z'), role: 'manager', records })

describe('the classification table', () => {
  it.each([
    ['household', 'CONFIDENTIAL'],
    ['leaf_ticket', 'CONFIDENTIAL'],
    ['input_advance', 'CONFIDENTIAL'],
    ['daily_leaf_price', 'INTERNAL'],
    ['public_lot_trace', 'PUBLIC'],
    ['bank_account_full', 'RESTRICTED'],
  ])('%s is %s', (dataset, level) => expect(datasetLevel(dataset)).toBe(level))

  it('a dataset that is not listed is CONFIDENTIAL, also one named like an object property', () => {
    expect(datasetLevel('something_new')).toBe('CONFIDENTIAL')
    expect(datasetLevel('constructor')).toBe('CONFIDENTIAL')
    expect(datasetLevel('')).toBe('CONFIDENTIAL')
  })

  it('the policy name SECRET is the bundle module name RESTRICTED', () => {
    expect(normalizeDocumentSensitivity('SECRET')).toBe('RESTRICTED')
  })
})

describe('planSubjectExport', () => {
  it('never releases confidential data to its subject', () => {
    expect(RELEASE_RESTRICTED_TO_SUBJECT).toBe(false)
  })

  it('withholds every confidential record and reports counts only', () => {
    const out = plan([row('h1', 'household', { phone: '0900000001', fields: { name: 'Zz' } }), row('t1', 'leaf_ticket'), row('t2', 'leaf_ticket'), row('a1', 'input_advance')])
    expect(out.manifest.files).toEqual([])
    expect(out.manifest.excludedCount).toBe(4)
    expect(out.artifacts).toEqual({})
    expect(out.withheld).toEqual([
      { dataset: 'household', level: 'CONFIDENTIAL', count: 1 },
      { dataset: 'input_advance', level: 'CONFIDENTIAL', count: 1 },
      { dataset: 'leaf_ticket', level: 'CONFIDENTIAL', count: 2 },
    ])
    expect(JSON.stringify(out)).not.toContain('0900000001')
  })

  it('exports an internal record with its personal fields masked and withholds the confidential one next to it', () => {
    const out = plan([row('p1', 'daily_leaf_price', { phone: '0912345678', fields: { phone: '0912345678', note: 'ok' } }), row('h1', 'household', { phone: '0987654321' })])
    expect(out.manifest.files.map((f) => f.dataset)).toEqual(['daily_leaf_price', 'daily_leaf_price'])
    expect(out.manifest.excludedCount).toBe(1)
    const json = out.artifacts['datasets/daily_leaf_price.json']
    expect(json).toContain('******5678')
    expect(json).not.toContain('0912345678')
    expect(JSON.stringify(out)).not.toContain('0987654321')
    expect(out.withheld).toEqual([{ dataset: 'household', level: 'CONFIDENTIAL', count: 1 }])
    expect(out.datasets).toEqual([
      { dataset: 'daily_leaf_price', level: 'INTERNAL', exported: 1, withheld: 0 },
      { dataset: 'household', level: 'CONFIDENTIAL', exported: 0, withheld: 1 },
    ])
  })

  it('a loader cannot lower a level: the table decides', () => {
    const out = plan([row('t1', 'leaf_ticket', { sensitivity: 'PUBLIC' })])
    expect(out.manifest.files).toEqual([])
    expect(out.withheld[0].count).toBe(1)
  })

  it('a record of another cooperative is a plain failure, nothing is returned', () => {
    expect(() => plan([{ id: 'x', htxProfileId: 'htx-b', dataset: 'household' }])).toThrow('subject export failed its own check')
  })

  it('no records is an empty manifest', () => {
    const out = plan([])
    expect(out.manifest.files).toEqual([])
    expect(out.withheld).toEqual([])
  })
})

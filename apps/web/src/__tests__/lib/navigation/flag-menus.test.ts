// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { flagMenuEntriesFor } from '@/lib/navigation/flag-menus'

const ALL_FLAGS = [
  'DXOS_QUICK_NOTES',
  'DXOS_CARE_TICKETS',
  'DXOS_WORKFLOW_RUNS',
  'DXOS_METRIC_SHADOW',
  'DXOS_ANOMALY_DRILLDOWN',
  'DXOS_DX_JOURNEY',
  'DXOS_SHOWCASE_MODE',
] as const

describe('flagMenuEntriesFor', () => {
  const prev: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of ALL_FLAGS) {
      prev[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of ALL_FLAGS) {
      if (prev[key] === undefined) delete process.env[key]
      else process.env[key] = prev[key]
    }
  })

  it('returns nothing for every role when runtime flags are off', () => {
    expect(flagMenuEntriesFor('manager')).toEqual([])
    expect(flagMenuEntriesFor('officer')).toEqual([])
    expect(flagMenuEntriesFor('accountant')).toEqual([])
    expect(flagMenuEntriesFor('farmer')).toEqual([])
  })

  it('exposes the flagged OS applications for manager when showcase flags are on', () => {
    for (const key of ALL_FLAGS) process.env[key] = '1'
    const hrefs = flagMenuEntriesFor('manager').map((entry) => entry.href)
    expect(hrefs).toEqual([
      '/manager/notes',
      '/manager/care-queue',
      '/manager/ai/workflow-runs',
      '/manager/data-quality',
      '/manager/data-quality/issues',
      '/manager/diagnostics',
      '/manager/dx-journey',
      '/manager/dashboard/dti-hpdi',
    ])
  })

  it('scopes quick notes and care queue appropriately per role', () => {
    process.env.DXOS_QUICK_NOTES = '1'
    process.env.DXOS_CARE_TICKETS = '1'
    process.env.DXOS_WORKFLOW_RUNS = '1'
    process.env.DXOS_SHOWCASE_MODE = '1'

    expect(flagMenuEntriesFor('officer').map((e) => e.href)).toEqual([
      '/officer/notes',
      '/officer/care-queue',
    ])
    expect(flagMenuEntriesFor('accountant').map((e) => e.href)).toEqual([
      '/accountant/notes',
    ])
    expect(flagMenuEntriesFor('farmer')).toEqual([])
  })
})

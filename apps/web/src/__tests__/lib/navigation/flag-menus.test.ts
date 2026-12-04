// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { enabledMenuSwitches } from '@/lib/flags/menu-switches'
import { flagMenuEntriesFor } from '@/lib/navigation/flag-menus'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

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
    // Ruling 95: only the studio entry; no menu links to the data-quality pages while the metric registry runs in shadow.
    expect(hrefs).toEqual(['/manager/dashboard/dti-hpdi'])
    expect(hrefs.some((href) => href.startsWith('/manager/data-quality'))).toBe(false)
  })

  it('adds nothing for the other roles: their switched rows come from menuFor', () => {
    process.env.DXOS_QUICK_NOTES = '1'
    process.env.DXOS_CARE_TICKETS = '1'
    process.env.DXOS_WORKFLOW_RUNS = '1'
    process.env.DXOS_SHOWCASE_MODE = '1'

    expect(flagMenuEntriesFor('officer')).toEqual([])
    expect(flagMenuEntriesFor('accountant')).toEqual([])
    expect(flagMenuEntriesFor('farmer')).toEqual([])
  })
})

// The owner's decision of 2026-12-05: the standard Core rows come from menuFor (Core 935b4f1c); flagMenuEntriesFor adds only
// what Core does not supply, so a link is never shown twice.
describe('the menu as the layouts build it', () => {
  const ROLES: Role[] = ['manager', 'officer', 'accountant', 'farmer']
  const STUDIO = '/manager/dashboard/dti-hpdi'
  const combined = (role: Role) => [...menuFor(role, ['tea-core'], enabledMenuSwitches()), ...flagMenuEntriesFor(role)]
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

  it('holds no href twice for any role with every switch and showcase mode on', () => {
    for (const key of ALL_FLAGS) process.env[key] = '1'
    for (const role of ROLES) {
      const hrefs = combined(role).map((entry) => entry.href)
      expect(hrefs.filter((href, i) => hrefs.indexOf(href) !== i)).toEqual([])
    }
  })

  it('shows the studio entry once for the manager with showcase mode on and never otherwise', () => {
    process.env.DXOS_SHOWCASE_MODE = '1'
    expect(combined('manager').filter((entry) => entry.href === STUDIO)).toHaveLength(1)
    for (const role of ROLES.filter((r) => r !== 'manager')) {
      expect(combined(role).some((entry) => entry.href === STUDIO)).toBe(false)
    }
    process.env.DXOS_SHOWCASE_MODE = '0'
    expect(combined('manager').some((entry) => entry.href === STUDIO)).toBe(false)
  })

  it('equals menuFor(role, packs) with every switch and showcase mode off', () => {
    for (const key of ALL_FLAGS) process.env[key] = '0'
    for (const role of ROLES) {
      expect(combined(role)).toEqual(menuFor(role, ['tea-core']))
    }
  })
})

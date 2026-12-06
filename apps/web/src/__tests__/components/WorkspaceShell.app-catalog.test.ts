// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { workspaceAppCatalog } from '@/components/layout/WorkspaceShell/workspace-app-catalog'
import { enabledMenuSwitches } from '@/lib/flags/menu-switches'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

const SWITCHES = ['DXOS_CARE_TICKETS', 'DXOS_QUICK_NOTES', 'DXOS_ANOMALY_DRILLDOWN', 'DXOS_DX_JOURNEY', 'DXOS_WORKFLOW_RUNS'] as const

// The twelve rows Core 935b4f1c gives behind menu switches, and the OS window (catalogue app) each one opens in.
const SWITCHED_ROWS: ReadonlyArray<readonly [Role, string, string]> = [
  ['manager', '/manager/care-queue', 'agent'],
  ['manager', '/manager/notes', 'notes'],
  ['manager', '/manager/diagnostics', 'dx-studio'],
  ['manager', '/manager/dx-journey', 'dx-studio'],
  ['manager', '/manager/ai/workflow-runs', 'agent'],
  ['officer', '/officer/care-queue', 'agent'],
  ['officer', '/officer/notes', 'notes'],
  ['officer', '/officer/diagnostics', 'dx-studio'],
  ['officer', '/officer/dx-journey', 'dx-studio'],
  ['accountant', '/accountant/notes', 'notes'],
  ['accountant', '/accountant/diagnostics', 'dx-studio'],
  ['accountant', '/accountant/dx-journey', 'dx-studio'],
]

describe('workspaceAppCatalog for the switched Core menu rows', () => {
  const prev: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const key of SWITCHES) {
      prev[key] = process.env[key]
      process.env[key] = '1'
    }
  })
  afterEach(() => {
    for (const key of SWITCHES) {
      if (prev[key] === undefined) delete process.env[key]
      else process.env[key] = prev[key]
    }
  })

  it.each(SWITCHED_ROWS)('%s: %s opens in the %s window app', (role, href, appId) => {
    const items = toNavItems(menuFor(role, ['tea-core'], enabledMenuSwitches()))
    expect(items.some((item) => item.href === href)).toBe(true)
    const owners = workspaceAppCatalog(items).filter((app) => app.routes.some((route) => route.href === href))
    expect(owners.map((app) => app.id)).toEqual([appId])
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { enabledMenuSwitches } from '@/lib/flags/menu-switches'

const NAMES = ['DXOS_CARE_TICKETS', 'DXOS_QUICK_NOTES', 'DXOS_ANOMALY_DRILLDOWN', 'DXOS_DX_JOURNEY', 'DXOS_WORKFLOW_RUNS']

describe('enabledMenuSwitches', () => {
  afterEach(() => {
    for (const name of NAMES) delete process.env[name]
  })

  test('reports nothing while every switch is off', () => {
    expect(enabledMenuSwitches()).toEqual([])
  })

  test.each(NAMES)('reports %s only while it is on', (name) => {
    process.env[name] = '0'
    expect(enabledMenuSwitches()).toEqual([])
    process.env[name] = 'true'
    expect(enabledMenuSwitches()).toEqual([name])
    process.env[name] = '1'
    expect(enabledMenuSwitches()).toEqual([name])
  })
})

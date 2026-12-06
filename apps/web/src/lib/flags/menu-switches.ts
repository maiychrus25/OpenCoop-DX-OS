// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isAnomalyDrilldownEnabled } from './anomaly-drilldown'
import { isCareTicketsEnabled } from './care-tickets'
import { isDxJourneyEnabled } from './dx-journey'
import { isQuickNotesEnabled } from './quick-notes'
import { isWorkflowRunsEnabled } from './workflow-runs'

const MENU_SWITCHES: ReadonlyArray<readonly [name: string, enabled: () => boolean]> = [
  ['DXOS_CARE_TICKETS', isCareTicketsEnabled],
  ['DXOS_QUICK_NOTES', isQuickNotesEnabled],
  ['DXOS_ANOMALY_DRILLDOWN', isAnomalyDrilldownEnabled],
  ['DXOS_DX_JOURNEY', isDxJourneyEnabled],
  ['DXOS_WORKFLOW_RUNS', isWorkflowRunsEnabled],
]

/** The names of the menu switches that are on now, read at call time for the role menus (`menuFor`). */
export function enabledMenuSwitches(): string[] {
  return MENU_SWITCHES.filter(([, enabled]) => enabled()).map(([name]) => name)
}

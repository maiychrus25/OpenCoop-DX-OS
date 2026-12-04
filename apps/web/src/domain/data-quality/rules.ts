// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type DqDimension = 'completeness' | 'freshness' | 'validity'
export type DqSeverity = 'P0_BLOCKER' | 'P1_WARN' | 'P2_INFO'
export type DqStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISMISSED'
/** The spec's `data_steward` is a manager here (Tech Lead ruling Q4): `HumanRole` has no steward. */
export type DqOwnerRole = 'manager' | 'accountant' | 'officer'

export interface DqRule {
  id: string
  dimension: DqDimension
  severity: DqSeverity
  owner_role: DqOwnerRole
}

export const DQ_SOURCE_ERROR = 'DQ-VAL-06'
export const DQ_SNAPSHOT_MISMATCH = 'DQ-VAL-07'
export const DQ_STALE_FIGURE = 'DQ-FRESH-06'

/** The rules this wave files (WP17-01 section 4; rulings Q4 and Q7). The table accepts any id of the form DQ-(COMP|FRESH|VAL)-NN. */
export const DQ_RULES: readonly DqRule[] = [
  { id: DQ_SOURCE_ERROR, dimension: 'validity', severity: 'P0_BLOCKER', owner_role: 'manager' },
  { id: DQ_SNAPSHOT_MISMATCH, dimension: 'validity', severity: 'P0_BLOCKER', owner_role: 'manager' },
  { id: DQ_STALE_FIGURE, dimension: 'freshness', severity: 'P1_WARN', owner_role: 'manager' },
]

/** A new item takes the severity and owner its rule gives here, so the two cannot drift. */
export function dqRule(id: string): DqRule {
  const rule = DQ_RULES.find((r) => r.id === id)
  if (!rule) throw new Error(`Unknown data quality rule: ${id}`)
  return rule
}

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type MetricRole = 'manager' | 'accountant' | 'officer'
export type MetricState = 'ok' | 'missing' | 'error' | 'na'

export interface MetricCatalogEntry {
  id: string
  version: number
  /** The rows of `core.metric_definitions` seeded by migration 20261204100000_metric_registry say the same (a database test pins it). */
  status: 'active' | 'deprecated'
  unit: string
  /** Who may read it (WP16-02 section 2). The officer has no money metric, as the chatbot has none (`role !== 'officer'`). */
  roles: readonly MetricRole[]
}

const ALL: readonly MetricRole[] = ['manager', 'accountant', 'officer']
const MONEY: readonly MetricRole[] = ['manager', 'accountant']
const MANAGER: readonly MetricRole[] = ['manager']

export const METRIC_CATALOG: readonly MetricCatalogEntry[] = [
  { id: 'leaf.net_kg', version: 1, status: 'active', unit: 'kg', roles: ALL },
  { id: 'leaf.amount_vnd', version: 1, status: 'active', unit: 'VND', roles: MONEY },
  { id: 'ticket.void_rate', version: 1, status: 'active', unit: 'ratio', roles: ALL },
  { id: 'payable.closed_unpaid_vnd', version: 1, status: 'active', unit: 'VND', roles: MONEY },
  { id: 'payable.open_total_vnd', version: 1, status: 'active', unit: 'VND', roles: MONEY },
  { id: 'settlement.period_total_vnd', version: 1, status: 'active', unit: 'VND', roles: MONEY },
  { id: 'settlement.close_to_paid_hours', version: 1, status: 'active', unit: 'hours', roles: MONEY },
  { id: 'settlement.line_first_pass_rate', version: 1, status: 'active', unit: 'ratio', roles: MONEY },
  { id: 'northstar.settlement_line_ok_rate', version: 1, status: 'active', unit: 'ratio', roles: MANAGER },
  { id: 'ai.proposal_approval_rate', version: 1, status: 'active', unit: 'ratio', roles: MANAGER },
  { id: 'payable.board_sum_legacy', version: 1, status: 'deprecated', unit: 'VND', roles: MONEY },
  { id: 'ai.proposal_reject_rate_legacy', version: 1, status: 'deprecated', unit: 'ratio', roles: MANAGER },
]

export function findMetric(id: string, version: number): MetricCatalogEntry | undefined {
  return METRIC_CATALOG.find((m) => m.id === id && m.version === version)
}

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'

export type MetricRole = 'manager' | 'accountant' | 'officer'
export type MetricState = 'ok' | 'missing' | 'error' | 'na'
export type MetricWindow = 'window' | 'instant' | 'period' | 'rolling_28d'

/** The six fields every metric must have (PO decision 2026-12-04, item 9). */
export interface MetricCatalogEntry {
  id: string
  /** The version of the formula: a stored value is tied to `id` + `version`, and a definition never changes once written. */
  version: number
  /** The rows of `core.metric_definitions` seeded by migration 20261204062500_metric_registry_shadow say the same (a database test pins it). */
  status: 'active' | 'deprecated'
  unit: string
  /** The kind of period the metric is measured over; the days themselves come with the read. */
  window: MetricWindow
  source: string
  /** A role, proposed and waiting for the owner's approval (WP16-02 decision 7). */
  owner: string
  /** The method (formula) version, `major.minor.patch`; the integer `version` moves when the method changes. */
  methodVersion: string
  /**
   * Provenance of the figures until a cooperative's real data is confirmed: the pilot data is synthetic (DEC-02), and the
   * north star has no external ledger yet. An observation stores its own state.
   */
  dataStatus: DataProvenance
  /** Who may read it (WP16-02 section 2). The officer has no money metric, as the chatbot has none (`role !== 'officer'`). */
  roles: readonly MetricRole[]
}

const ALL: readonly MetricRole[] = ['manager', 'accountant', 'officer']
const MONEY: readonly MetricRole[] = ['manager', 'accountant']
const MANAGER: readonly MetricRole[] = ['manager']

export const METRIC_CATALOG: readonly MetricCatalogEntry[] = [
  { id: 'leaf.net_kg', version: 1, status: 'active', unit: 'kg', window: 'window', source: 'app_tea.fresh_leaf_tickets.net_kg', owner: 'purchasing_key_user', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: ALL },
  { id: 'leaf.amount_vnd', version: 1, status: 'active', unit: 'VND', window: 'window', source: 'app_tea.fresh_leaf_tickets.amount_vnd', owner: 'accountant', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'ticket.void_rate', version: 1, status: 'active', unit: 'ratio', window: 'window', source: 'app_tea.fresh_leaf_tickets.status', owner: 'qa_data', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: ALL },
  { id: 'payable.closed_unpaid_vnd', version: 1, status: 'active', unit: 'VND', window: 'instant', source: 'app_tea.member_settlements.payable_vnd', owner: 'accountant', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'payable.open_total_vnd', version: 1, status: 'active', unit: 'VND', window: 'instant', source: 'app_tea.fresh_leaf_tickets, input_advances, member_ledger_entries, member_settlements', owner: 'accountant', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'settlement.period_total_vnd', version: 1, status: 'active', unit: 'VND', window: 'period', source: 'app_tea.member_settlements.payable_vnd', owner: 'accountant', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'settlement.close_to_paid_hours', version: 1, status: 'active', unit: 'hours', window: 'period', source: 'app_tea.member_settlements.paid_at', owner: 'ba', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'settlement.line_first_pass_rate', version: 1, status: 'active', unit: 'ratio', window: 'period', source: 'app_tea.member_settlements, fresh_leaf_tickets, member_ledger_entries', owner: 'qa_data', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'northstar.settlement_line_ok_rate', version: 1, status: 'active', unit: 'ratio', window: 'period', source: 'member_settlements and the external ledger count D_ext', owner: 'po_ba', methodVersion: '1.0.0', dataStatus: 'insufficient_evidence', roles: MANAGER },
  { id: 'ai.proposal_approval_rate', version: 1, status: 'active', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MANAGER },
  { id: 'payable.board_sum_legacy', version: 1, status: 'deprecated', unit: 'VND', window: 'instant', source: 'DirectorBoardUseCase payable block', owner: 'accountant', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MONEY },
  { id: 'ai.proposal_reject_rate_legacy', version: 1, status: 'deprecated', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', methodVersion: '1.0.0', dataStatus: 'synthetic', roles: MANAGER },
]

export function findMetric(id: string, version: number): MetricCatalogEntry | undefined {
  return METRIC_CATALOG.find((m) => m.id === id && m.version === version)
}

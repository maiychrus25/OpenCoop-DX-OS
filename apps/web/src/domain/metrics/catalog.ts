// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type MetricRole = 'manager' | 'accountant' | 'officer'
export type MetricState = 'ok' | 'missing' | 'error' | 'na'
export type MetricWindow = 'window' | 'instant' | 'period' | 'rolling_28d'

/**
 * The definition half of the six mandatory fields (PO decision 2026-12-04, item 9): `unit`, `window`, `source`, `owner` and the
 * method version, which is `version` (one number, so it cannot drift from a second literal). The sixth, the data status, is not
 * a property of a formula but of the cooperative's data: every `MetricReading` and every stored observation carries it.
 */
export interface MetricCatalogEntry {
  id: string
  /** The method version: a stored value is tied to `id` + `version`, and a definition's formula never changes once written. */
  version: number
  /** The rows of `core.metric_definitions` seeded by migration 20261204062500_metric_registry_shadow say the same (a database test pins it). */
  status: 'active' | 'deprecated'
  unit: string
  /** The kind of period the metric is measured over; the days themselves come with the read. */
  window: MetricWindow
  source: string
  /** A role, proposed and waiting for the owner's approval (WP16-02 decision 7). */
  owner: string
  /** Who may read it (WP16-02 section 2). The officer has no money metric, as the chatbot has none (`role !== 'officer'`). */
  roles: readonly MetricRole[]
  /** The pack a cooperative needs for the figure to mean anything: `tea-core` for every figure read from `app_tea`, null for the rest (the AI rate). */
  pack: 'tea-core' | null
}

const ALL: readonly MetricRole[] = ['manager', 'accountant', 'officer']
const MONEY: readonly MetricRole[] = ['manager', 'accountant']
const MANAGER: readonly MetricRole[] = ['manager']

/** A period is closed on time when it is closed within this many days after its last day. */
export const ON_TIME_CLOSE_DAYS = 3

/**
 * `ai.proposal_approval_rate@2` is `missing` below this many decisions on agent proposals in its window. PROVISIONAL: a question for the
 * Product Owner (WP21-02); stored as the code's constant, not as `min_coverage` (which is a ratio of 0 to 1 and is NULL for this definition).
 */
export const MIN_AGENT_DECISIONS = 10

export const METRIC_CATALOG: readonly MetricCatalogEntry[] = [
  { id: 'leaf.net_kg', version: 1, status: 'active', unit: 'kg', window: 'window', source: 'app_tea.fresh_leaf_tickets.net_kg', owner: 'purchasing_key_user', roles: ALL, pack: 'tea-core' },
  { id: 'leaf.amount_vnd', version: 1, status: 'active', unit: 'VND', window: 'window', source: 'app_tea.fresh_leaf_tickets.amount_vnd', owner: 'accountant', roles: MONEY, pack: 'tea-core' },
  { id: 'ticket.void_rate', version: 1, status: 'active', unit: 'ratio', window: 'window', source: 'app_tea.fresh_leaf_tickets.status', owner: 'qa_data', roles: ALL, pack: 'tea-core' },
  { id: 'payable.closed_unpaid_vnd', version: 1, status: 'active', unit: 'VND', window: 'instant', source: 'app_tea.member_settlements.payable_vnd', owner: 'accountant', roles: MONEY, pack: 'tea-core' },
  { id: 'payable.open_total_vnd', version: 1, status: 'active', unit: 'VND', window: 'instant', source: 'app_tea.fresh_leaf_tickets, input_advances, member_ledger_entries, member_settlements', owner: 'accountant', roles: MONEY, pack: 'tea-core' },
  { id: 'settlement.period_total_vnd', version: 1, status: 'active', unit: 'VND', window: 'period', source: 'app_tea.member_settlements.payable_vnd', owner: 'accountant', roles: MONEY, pack: 'tea-core' },
  { id: 'settlement.close_to_paid_hours', version: 1, status: 'active', unit: 'hours', window: 'period', source: 'app_tea.member_settlements.paid_at', owner: 'ba', roles: MONEY, pack: 'tea-core' },
  { id: 'settlement.line_first_pass_rate', version: 1, status: 'active', unit: 'ratio', window: 'period', source: 'app_tea.member_settlements, fresh_leaf_tickets, member_ledger_entries', owner: 'qa_data', roles: MONEY, pack: 'tea-core' },
  // PO decision 2026-12-04, item 8: K = 3 days. A baseline first: no goal list and no agent may name it (an architecture test pins that).
  { id: 'period_closed_on_time_rate', version: 1, status: 'active', unit: 'ratio', window: 'window', source: 'app_tea.settlement_periods.closed_at, date_to', owner: 'ba', roles: MONEY, pack: 'tea-core' },
  { id: 'northstar.settlement_line_ok_rate', version: 1, status: 'active', unit: 'ratio', window: 'period', source: 'member_settlements and the external ledger count D_ext', owner: 'po_ba', roles: MANAGER, pack: 'tea-core' },
  { id: 'ai.proposal_approval_rate', version: 1, status: 'active', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', roles: MANAGER, pack: null },
  // Wave 5 S7, shadow only: version 2 counts proposals of the agent origin only, and the two agent figures below have no screen and no goal list.
  { id: 'ai.proposal_approval_rate', version: 2, status: 'active', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', roles: MANAGER, pack: null },
  { id: 'ai.execution_success_rate', version: 1, status: 'active', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', roles: MANAGER, pack: null },
  { id: 'ai.cost_per_outcome', version: 1, status: 'active', unit: 'USD', window: 'rolling_28d', source: 'platform.agent_runs.cost_estimate and platform.agent_proposals.outcome_status', owner: 'ai_lead', roles: MANAGER, pack: null },
  { id: 'payable.board_sum_legacy', version: 1, status: 'deprecated', unit: 'VND', window: 'instant', source: 'DirectorBoardUseCase payable block', owner: 'accountant', roles: MONEY, pack: 'tea-core' },
  { id: 'ai.proposal_reject_rate_legacy', version: 1, status: 'deprecated', unit: 'ratio', window: 'rolling_28d', source: 'platform.agent_proposals', owner: 'ai_lead', roles: MANAGER, pack: null },
]

export function findMetric(id: string, version: number): MetricCatalogEntry | undefined {
  return METRIC_CATALOG.find((m) => m.id === id && m.version === version)
}

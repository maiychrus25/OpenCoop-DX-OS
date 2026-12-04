// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type AgentRunTrigger = 'schedule' | 'event' | 'manual' | 'message'
/** The seven `error_category` codes of the agent tables (the SQL CHECK repeats them; a test pins that the two lists are equal). */
export const AGENT_ERROR_CATEGORIES = [
  'budget_exhausted_or_unpriced',
  'external_llm_disabled',
  'provider_unavailable_or_timeout',
  'policy_or_rbac_blocked',
  'evidence_stale_or_invalid',
  'execution_domain_error',
  'bookkeeping_or_infra_error',
] as const
export type AgentErrorCategory = (typeof AGENT_ERROR_CATEGORIES)[number]

export type AgentRunTerminalStatus = 'ok' | 'failed' | 'skipped'

export interface StartAgentRunInput {
  htxCode: string
  agent: string
  trigger: AgentRunTrigger
  provider?: string | null
  model?: string | null
  promptVersion?: string | null
  inputHash?: string | null
  /** A uuid that came from an event; used only if no other cooperative's run or proposal already carries it. */
  correlationId?: string | null
  /** The outbox event that started the run. */
  sourceEventId?: string | null
  /** `<agent>@<version>` from the registry; set by the web, never by the agent. */
  profileVersion?: string | null
}

export interface FinishAgentRunInput {
  status: AgentRunTerminalStatus
  provider?: string | null
  model?: string | null
  tokensIn?: number | null
  tokensOut?: number | null
  costEstimate?: number | null
  /** Provider calls that left the server during the run; each run with calls gets one audit event. */
  externalCalls?: number | null
  error?: string | null
  errorCategory?: AgentErrorCategory | null
}

/** `already_finished`: the run was finished before; nothing was changed. */
export type FinishRunResult = 'finished' | 'already_finished' | 'not_found'

/** Money counted against the month: finished runs by cost, running runs (younger than the TTL) by reservation; never both. */
export interface PeriodSpend {
  spent: number
  reserved: number
}

/**
 * Stored cost of runs finished in the last 24 hours and in the seven days before them (the same notion as `spent`), the distinct Vietnam
 * days of the baseline with such spending, and how many finished paid runs of unknown cost (no stored cost) fall in each window.
 */
export interface RecentSpend {
  last24h: number
  baseline: number
  baselineDays: number
  unknownLast24h: number
  unknownBaseline: number
}

export interface AgentRunRepository {
  start(input: StartAgentRunInput): Promise<{ id: string; correlationId: string }>
  finish(htxCode: string, id: string, input: FinishAgentRunInput): Promise<FinishRunResult>
  /** The stored status of the cooperative's run, or null when it is not theirs. */
  statusOf(htxCode: string, id: string): Promise<string | null>
  /** With `agent`, the run must also have been recorded under that agent name. */
  existsForHtx(htxCode: string, id: string, agent?: string): Promise<boolean>
  /** What the cooperative's runs started in [start, end) count against the month. */
  spentBetween(htxCode: string, start: Date, end: Date): Promise<PeriodSpend>
  /** Spend finished in (now - 24h, now] and in (now - 8d, now - 24h]; unknown-cost runs are counted apart, never as a cost. */
  recentSpend(htxCode: string, now: Date): Promise<RecentSpend>
}

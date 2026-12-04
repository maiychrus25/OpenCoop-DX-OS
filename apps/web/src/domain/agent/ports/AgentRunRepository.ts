// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type AgentRunTrigger = 'schedule' | 'event' | 'manual' | 'message'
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
}

export interface AgentRunRepository {
  start(input: StartAgentRunInput): Promise<{ id: string; correlationId: string }>
  finish(htxCode: string, id: string, input: FinishAgentRunInput): Promise<boolean>
  /** With `agent`, the run must also have been recorded under that agent name. */
  existsForHtx(htxCode: string, id: string, agent?: string): Promise<boolean>
  /** Sum of the estimated cost of the cooperative's runs started in [start, end). */
  spentBetween(htxCode: string, start: Date, end: Date): Promise<number>
}

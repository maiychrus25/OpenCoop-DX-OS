// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Mirrors the JSON of `/api/care/tickets` and `/api/care/tickets/summary` (see docs/api-contract.md). */
export type ClockState = 'on_track' | 'warning' | 'breached' | 'met' | 'paused' | 'not_applicable'
export type DataStatus = 'real' | 'synthetic' | 'insufficient_evidence'
export type CareTopic = 'complaint' | 'health' | 'needs_human' | 'timeout' | 'guard_refused' | 'send_failed' | 'staff_takeover'
export type TopicFilter = CareTopic | 'none'

export interface ClockView {
  state: ClockState
  elapsedMinutes: number
  targetMinutes: number
}

export interface CareTicket {
  id: string
  sessionId: string
  status: 'open' | 'closed'
  ownerUserId: string | null
  ownerName: string | null
  openedAt: string
  closedAt: string | null
  closeKind: 'resolved' | 'released' | 'source_closed' | null
  pausedAt: string | null
  topic: CareTopic | null
  channel: string
  customerLabel: string
  sla: { response: ClockView; resolution: ClockView }
  csat: { askedAt: string | null; score: number | null }
  dataStatus: DataStatus | null
}

export interface TicketPage {
  items: CareTicket[]
  nextCursor: string | null
}

export interface TicketSummary {
  open: number
  byTopic: Record<TopicFilter, number>
  sla: { response: { warning: number; breached: number }; resolution: { warning: number; breached: number } }
  scanned: number
  partial: boolean
  dataStatus: DataStatus
}

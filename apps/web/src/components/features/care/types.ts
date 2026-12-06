// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Mirrors the JSON of `/api/agent/conversations` (see application/care/conversation-view.ts). */
export type CareKind = 'sales' | 'cs'
export type CareStatus = 'open' | 'handed_off' | 'closed'
export type CareChannel = 'telegram' | 'zalo' | 'web'
export type CareRole = 'user' | 'assistant' | 'staff'

export interface CareSession {
  id: string
  channel: CareChannel
  kind: CareKind
  status: CareStatus
  customer_label: string
  assigned_to: string | null
  assigned_to_me: boolean
  handed_off_at: string | null
  last_message_at: string
  created_at: string
}

export interface CareListItem extends CareSession {
  last_message: { role: CareRole; content: string } | null
}

export interface CareMessage {
  id: number
  role: CareRole
  content: string
  intent: string | null
  created_at: string
}

export interface CareSummaryParts {
  chu_de?: string
  yeu_cau?: string
  trang_thai?: string
  viec_can_lam?: string
}

/** The care ticket of a conversation (camelCase, as the detail route sends it); null while DXOS_CARE_TICKETS is off. */
export interface CareTicket {
  id: string
  status: 'open' | 'closed'
  ownerUserId: string | null
  openedAt: string
  firstResponseAt: string | null
  closeKind: 'resolved' | 'released' | 'source_closed' | null
  closedAt: string | null
  resolutionProofVi: string | null
  reopenCount: number
  previousTicketId: string | null
  pausedAt: string | null
}

export interface CareDetail {
  session: CareSession
  messages: CareMessage[]
  summary_parts: CareSummaryParts | null
  quick_replies: string[]
  /** Optional so a response without the field reads as no ticket. */
  ticket?: CareTicket | null
}

export const CARE_PAGE_SIZE = 20
export const CARE_REPLY_MAX_LENGTH = 1000
/** The closing proof, counted in code points after trimming, as the server counts it (care-ticket-sql.ts). */
export const CARE_PROOF_MIN_LENGTH = 10
export const CARE_PROOF_MAX_LENGTH = 500

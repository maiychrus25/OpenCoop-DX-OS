// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { ChatSessionService } from '@/application/agent/session/ChatSessionService'
import type { CareSessionFilter, CareSessionListItem, ChatMessage, ChatSession } from '@/domain/agent/chat-session'
import { ConflictError, NotFoundError, UnprocessableError, ValidationError } from '@/domain/errors'

/** The last three exist only with care tickets on: closing needs evidence (422), an owner (409) and no linked task still waiting for acceptance (409). */
export type StaffOutcome = 'ok' | 'not_found' | 'conflict' | 'not_yours' | 'evidence_required' | 'ticket_no_owner' | 'open_acceptance_task'
export interface StaffCloseOptions { resolutionProofVi?: string }
export interface StaffActor { id: string; role: 'manager' | 'officer' }

/** Records the staff turn and queues it on the session's channel in one transaction, only while the session is `handed_off` and held by the sender. */
export interface StaffReplyWriter {
  sendStaff(input: { htxCode: string; sessionId: string; staffId: string; text: string }): Promise<'sent' | 'not_handed_off' | 'not_yours' | 'not_found'>
}

/** Takeover, release and close, each with its audit row in the same transaction as the change. */
export interface StaffSessionActions {
  takeOver(htxCode: string, sessionId: string, actor: StaffActor): Promise<StaffOutcome>
  release(htxCode: string, sessionId: string, actor: StaffActor): Promise<StaffOutcome>
  close(htxCode: string, sessionId: string, actor: StaffActor, options?: StaffCloseOptions): Promise<StaffOutcome>
}

/** The care ticket of a conversation as the screens read it. */
export type TicketView = {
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

/** The live ticket of a session, or its newest one; null when it never had one. */
export interface TicketReader {
  forSession(htxCode: string, sessionId: string): Promise<TicketView | null>
}

export interface ConversationDetail {
  session: ChatSession
  messages: ChatMessage[]
  summaryParts: Record<string, unknown> | null
  /** The suggestions A13 stored with its last answer, for staff to pick from. */
  quickReplies: string[]
}

export interface ConversationDeps {
  sessions: Pick<ChatSessionService, 'listCare' | 'getCare'>
  staffReplies: StaffReplyWriter
  actions: StaffSessionActions
  /** Absent in tests that do not read tickets; the route asks only with DXOS_CARE_TICKETS on. */
  tickets?: TicketReader
}

/** What staff do on the conversations screen (spec 2.3): look, take over, answer, give back, close. */
export class ConversationService {
  constructor(private readonly deps: ConversationDeps) {}

  list(htxCode: string, filter: CareSessionFilter, page: number): Promise<{ items: CareSessionListItem[]; total: number }> {
    return this.deps.sessions.listCare(htxCode, filter, { page })
  }

  async detail(htxCode: string, sessionId: string): Promise<ConversationDetail> {
    const { session, messages } = await this.deps.sessions.getCare(htxCode, sessionId)
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
    const raw = lastAssistant?.intent?.quick_replies
    const quickReplies = Array.isArray(raw) ? raw.filter((q): q is string => typeof q === 'string').slice(0, 5) : []
    return { session, messages, summaryParts: session.summaryParts, quickReplies }
  }

  takeOver(htxCode: string, sessionId: string, actor: StaffActor): Promise<ChatSession> {
    return this.act(htxCode, sessionId, this.deps.actions.takeOver(htxCode, sessionId, actor))
  }

  release(htxCode: string, sessionId: string, actor: StaffActor): Promise<ChatSession> {
    return this.act(htxCode, sessionId, this.deps.actions.release(htxCode, sessionId, actor))
  }

  /** `rest` is the evidence (care tickets on); without it the action is called with the three arguments it always had. */
  close(htxCode: string, sessionId: string, actor: StaffActor, ...rest: [options?: StaffCloseOptions]): Promise<ChatSession> {
    return this.act(htxCode, sessionId, this.deps.actions.close(htxCode, sessionId, actor, ...rest))
  }

  async ticketOf(htxCode: string, sessionId: string): Promise<TicketView | null> {
    return (await this.deps.tickets?.forSession(htxCode, sessionId)) ?? null
  }

  private async act(htxCode: string, sessionId: string, run: Promise<StaffOutcome>): Promise<ChatSession> {
    this.refuse(await run)
    return (await this.deps.sessions.getCare(htxCode, sessionId)).session
  }

  private refuse(outcome: StaffOutcome): void {
    if (outcome === 'not_found') throw new NotFoundError('Không tìm thấy phiên tư vấn.')
    if (outcome === 'not_yours') throw new ConflictError('care_session_not_yours', 'Phiên đang do cán bộ khác phụ trách.')
    if (outcome === 'evidence_required') throw new UnprocessableError('EVIDENCE_REQUIRED', 'Cần ghi rõ cách đã giải quyết (10 đến 500 ký tự) trước khi đóng.')
    if (outcome === 'ticket_no_owner') throw new ConflictError('TICKET_NO_OWNER', 'Phiếu chưa có người phụ trách: hãy nhận phiên trước khi đóng.')
    if (outcome === 'open_acceptance_task') throw new ConflictError('OPEN_ACCEPTANCE_TASK', 'Còn việc đang chờ nghiệm thu của phiếu này.')
    if (outcome === 'conflict') throw new ConflictError('care_session_transition', 'Phiên đang ở trạng thái không cho phép thao tác này.')
  }

  /** The writer audits the reply in its own transaction (`care.session.staff_message`), so the trail cannot miss a sent message. */
  async reply(htxCode: string, sessionId: string, staffId: string, text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) throw new ValidationError('Nội dung trả lời không được để trống.')
    const outcome = await this.deps.staffReplies.sendStaff({ htxCode, sessionId, staffId, text: trimmed })
    if (outcome === 'not_found') this.refuse('not_found')
    if (outcome === 'not_handed_off') this.refuse('conflict')
    if (outcome === 'not_yours') this.refuse('not_yours')
  }
}

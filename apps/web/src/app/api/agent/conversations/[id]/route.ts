// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { conversationService } from '@/application/care/care-services'
import { messageView, sessionView } from '@/application/care/conversation-view'
import { requireCareStaff, sessionIdOf } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'

/** One conversation: the session, its messages (oldest first, last 200), the four-part summary, A13's latest quick replies and its care ticket (null while DXOS_CARE_TICKETS is off). */
async function getConversation(_request: Request, context: unknown) {
  const tenant = await requireCareStaff()
  const sessionId = await sessionIdOf(context)
  const service = conversationService()
  const detail = await service.detail(tenant.htxCode, sessionId)
  const ticket = isCareTicketsEnabled() ? await service.ticketOf(tenant.htxCode, sessionId) : null
  return NextResponse.json({
    data: {
      session: sessionView(detail.session, tenant.userId),
      messages: detail.messages.map(messageView),
      summary_parts: detail.summaryParts,
      quick_replies: detail.quickReplies,
      ticket,
    },
  })
}

export const GET = withErrorHandler(getConversation)

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ChatSessionService } from '@/application/agent/session/ChatSessionService'
import { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'
import { PolicyCheckUnavailableError } from '@/domain/errors'
import { localDay } from '@/domain/shared/local-day'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { PostgresCareRequestRepository } from '@/infrastructure/db/agent/PostgresCareRequestRepository'
import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'
import { PostgresCareReplyWriter } from '@/infrastructure/db/care/PostgresCareReplyWriter'
import { PostgresCareTicketOps } from '@/infrastructure/db/care/PostgresCareTicketOps'
import { PostgresCareTicketReader } from '@/infrastructure/db/care/PostgresCareTicketReader'
import { PrismaCareGroundingSource } from '@/infrastructure/db/care/PrismaCareGroundingSource'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'
import { CareEntry } from './CareEntry'
import { CareService } from './CareService'
import { ConversationService } from './ConversationService'
import { CareGroundingBuilder } from './grounding'

function origin(): string {
  const raw = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? ''
  try {
    return new URL(raw).origin
  } catch {
    return ''
  }
}

export function careService(): CareService {
  return new CareService({
    requests: new PostgresCareRequestRepository(),
    sessions: new ChatSessionService(new PostgresChatSessionRepository()),
    grounding: new CareGroundingBuilder(new PrismaCareGroundingSource(), origin(), () => localDay(new Date())),
    replies: new PostgresCareReplyWriter(),
  })
}

/** Customer entry for Telegram and Zalo: deep link / `mua <HTX>` and the routing of later messages. */
export function careEntry(): CareEntry {
  return new CareEntry({
    profileOf: async (htxCode) => {
      const row = await new PrismaCareGroundingSource().profile(htxCode)
      return row ? { name: row.name, phone: row.phone } : null
    },
    enabled: (htxCode) => new PostgresCareRequestRepository().isCareEnabled(htxCode),
    sessions: new ChatSessionService(new PostgresChatSessionRepository()),
    enqueueReply: enqueueCareReply,
    optOutCustomer: async (htxCode, channel, externalUserId) => {
      await new PostgresChatSessionRepository().optOutCustomer(htxCode, channel, externalUserId)
    },
    recordCsat: async (channel, externalUserId, score) => (isCareTicketsEnabled() ? new PostgresCareTicketOps().recordCsat(channel, externalUserId, score) : null),
  })
}

/**
 * Entry point for the customer-message path (the entry above calls it after the message is recorded): queues a grounded request for A13
 * when the cooperative has `customer_care` on. Returns the request id, or null; never throws.
 */
export function enqueueCareReply(htxCode: string, sessionId: string, text: string): Promise<string | null> {
  return careService().enqueueForCustomerMessage(htxCode, sessionId, text)
}

/** The conversations screen's service: list, detail, takeover, release, close and staff replies, with audit. */
export function conversationService(): ConversationService {
  const writer = new PostgresCareReplyWriter()
  return new ConversationService({
    sessions: new ChatSessionService(new PostgresChatSessionRepository()),
    staffReplies: writer,
    actions: writer,
    tickets: new PostgresCareTicketReader(),
  })
}

/** Pause, resume, reopen, the ticket list and the stats (all behind DXOS_CARE_TICKETS in their routes). */
export function careTicketOps(): PostgresCareTicketOps {
  return new PostgresCareTicketOps()
}

/** Names of the cooperative's active managers and officers by user id, the directory the staff-task screens use. Empty while Keycloak cannot be asked: a list never fails for a name. */
export async function careOwnerNames(htxCode: string): Promise<Map<string, string>> {
  const directory = new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository())
  try {
    return new Map((await directory.usersStrictWithRoles(htxCode, ['manager', 'officer'])).map((u) => [u.ref.replace(/^user:/, ''), u.name]))
  } catch (error) {
    if (error instanceof PolicyCheckUnavailableError) return new Map()
    throw error
  }
}

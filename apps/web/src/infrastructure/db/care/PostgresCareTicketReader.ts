// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { TicketReader, TicketView } from '@/application/care/ConversationService'
import { prisma } from '@/infrastructure/db/prisma.client'

export type TicketRow = {
  id: string
  status: 'open' | 'closed'
  owner_user_id: string | null
  opened_at: Date
  first_response_at: Date | null
  close_kind: 'resolved' | 'released' | 'source_closed' | null
  closed_at: Date | null
  resolution_proof_vi: string | null
  reopen_count: number
  previous_ticket_id: string | null
  paused_at: Date | null
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

export function toTicketView(r: TicketRow): TicketView {
  return {
    id: r.id, status: r.status, ownerUserId: r.owner_user_id, openedAt: r.opened_at.toISOString(), firstResponseAt: iso(r.first_response_at),
    closeKind: r.close_kind, closedAt: iso(r.closed_at), resolutionProofVi: r.resolution_proof_vi, reopenCount: r.reopen_count,
    previousTicketId: r.previous_ticket_id, pausedAt: iso(r.paused_at),
  }
}

export class PostgresCareTicketReader implements TicketReader {
  /** The live ticket of the session, else its newest; always scoped by the caller's cooperative. */
  async forSession(htxCode: string, sessionId: string): Promise<TicketView | null> {
    const rows = await prisma.$queryRaw<TicketRow[]>`
      SELECT id::text AS id, status, owner_user_id, opened_at, first_response_at, close_kind, closed_at, resolution_proof_vi, reopen_count,
             previous_ticket_id::text AS previous_ticket_id, paused_at
      FROM platform.care_tickets
      WHERE session_id = ${sessionId}::uuid AND htx_code = ${htxCode}
      ORDER BY (status = 'open') DESC, opened_at DESC
      LIMIT 1
    `
    return rows[0] ? toTicketView(rows[0]) : null
  }
}

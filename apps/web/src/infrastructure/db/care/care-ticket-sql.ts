// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Prisma } from '@prisma/client'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'

type Tx = Prisma.TransactionClient

/**
 * Every function here is a no-op (no statement at all) while DXOS_CARE_TICKETS is off, so the callers stay as they were.
 * They run inside the transaction that changes the session, so a ticket exists exactly when its hand-off does.
 */

/**
 * The live ticket of a handed-off session: one per hand-off episode (`source_id` carries the hand-off time), and a replay, a reassignment or a
 * concurrent hand-off writes nothing new (the partial unique index on the session, and the source key). `previous_ticket_id` is the newest
 * `resolved` ticket of the same customer in the same cooperative closed within 7 days. An owner given by the caller replaces the ticket's owner.
 */
export async function openLiveTicket(tx: Tx, htxCode: string, sessionId: string, ownerUserId: string | null): Promise<void> {
  if (!isCareTicketsEnabled()) return
  await tx.$executeRaw`
    INSERT INTO platform.care_tickets (htx_code, session_id, source_channel, source_id, owner_user_id, previous_ticket_id)
    SELECT s.htx_code, s.id, s.channel, 'handoff:' || s.id::text || ':' || extract(epoch FROM s.handed_off_at)::text, ${ownerUserId}::text,
           (SELECT p.id FROM platform.care_tickets p JOIN platform.chat_sessions ps ON ps.id = p.session_id
             WHERE p.htx_code = s.htx_code AND ps.channel = s.channel AND ps.external_user_id = s.external_user_id
               AND p.status = 'closed' AND p.close_kind = 'resolved' AND p.closed_at >= now() - interval '7 days'
             ORDER BY p.closed_at DESC LIMIT 1)
    FROM platform.chat_sessions s
    WHERE s.id = ${sessionId}::uuid AND s.htx_code = ${htxCode} AND s.status = 'handed_off' AND s.handed_off_at IS NOT NULL
    ON CONFLICT DO NOTHING
  `
  if (ownerUserId !== null) {
    await tx.$executeRaw`
      UPDATE platform.care_tickets SET owner_user_id = ${ownerUserId}, updated_at = now()
      WHERE session_id = ${sessionId}::uuid AND htx_code = ${htxCode} AND status = 'open' AND owner_user_id IS DISTINCT FROM ${ownerUserId}
    `
  }
}

/** Closes the live tickets of sessions that just closed or went back to the AI. A null cooperative covers erasure across cooperatives. Not `resolved`: that needs evidence and goes through the close route. */
export async function closeTicketsForSessions(tx: Tx, htxCode: string | null, sessionIds: string[], kind: 'released' | 'source_closed'): Promise<void> {
  if (!isCareTicketsEnabled() || !sessionIds.length) return
  await tx.$executeRaw`
    UPDATE platform.care_tickets SET status = 'closed', close_kind = ${kind}, closed_at = now(), updated_at = now()
    WHERE status = 'open' AND session_id = ANY(${sessionIds}::uuid[]) AND (${htxCode}::text IS NULL OR htx_code = ${htxCode})
  `
}

/** The first staff answer on the live ticket; later answers leave it alone. */
export async function markFirstResponse(tx: Tx, sessionId: string): Promise<void> {
  if (!isCareTicketsEnabled()) return
  await tx.$executeRaw`
    UPDATE platform.care_tickets SET first_response_at = now(), updated_at = now()
    WHERE session_id = ${sessionId}::uuid AND status = 'open' AND first_response_at IS NULL
  `
}

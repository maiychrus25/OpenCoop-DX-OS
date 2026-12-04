// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Prisma } from '@prisma/client'
import { emitEvent } from '@/infrastructure/db/outbox/emit-event'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'

type Tx = Prisma.TransactionClient

/**
 * Every function here but `redactProofsOfCustomer` is a no-op (no statement at all) while DXOS_CARE_TICKETS is off, so the callers stay as they were.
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
export async function markFirstResponse(tx: Tx, htxCode: string, sessionId: string): Promise<void> {
  if (!isCareTicketsEnabled()) return
  await tx.$executeRaw`
    UPDATE platform.care_tickets SET first_response_at = now(), updated_at = now()
    WHERE session_id = ${sessionId}::uuid AND htx_code = ${htxCode} AND status = 'open' AND first_response_at IS NULL
  `
}

/** What replaces the staff-typed proof of a customer who was erased. At least 10 characters (the CHECK); the guard trigger allows exactly this change on a closed ticket. */
export const ERASED_PROOF_VI = '[Đã xoá theo yêu cầu của khách]'

/**
 * Erasing a customer: the proof text of every ticket of their sessions (any cooperative, open or closed) becomes the placeholder, in the erasure's
 * transaction. A privacy path, so it runs whatever DXOS_CARE_TICKETS says, and it asks `to_regclass` first so a database without the table (dropped
 * after a rollback) never fails the erasure: a statement that names a missing table would abort the transaction and lose the message deletion.
 */
export async function redactProofsOfCustomer(tx: Tx, channel: string, externalUserId: string | null, userId: string | null): Promise<void> {
  const present = await tx.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('platform.care_tickets') IS NOT NULL AS ok`
  if (!present[0]?.ok) return
  await tx.$executeRaw`
    UPDATE platform.care_tickets SET resolution_proof_vi = ${ERASED_PROOF_VI}, updated_at = now()
    WHERE resolution_proof_vi IS NOT NULL AND resolution_proof_vi <> ${ERASED_PROOF_VI}
      AND session_id IN (SELECT id FROM platform.chat_sessions
                         WHERE channel = ${channel} AND (external_user_id = ${externalUserId} OR linked_user_id = ${userId}))
  `
}

export type ResolveOutcome = 'none' | 'ok' | 'evidence_required' | 'ticket_no_owner' | 'open_acceptance_task'

const PROOF_MIN = 10
const PROOF_MAX = 500

/**
 * Closing a conversation with a live ticket: the ticket is `resolved` only with written evidence (10 to 500 characters), an owner (an unowned
 * ticket is owned by the manager who closes it, never by an officer) and no linked task still waiting for acceptance. Every check comes before the
 * first write, so a refusal changes nothing. `none` means no live ticket (switch off, or a hand-off from before the switch): the caller closes as it always did.
 * The event carries ids and the close kind only: the proof is free text and stays in the ticket row.
 */
export async function resolveLiveTicket(
  tx: Tx,
  input: { htxCode: string; sessionId: string; sessionAssignee: string | null; actor: { id: string; role: 'manager' | 'officer' }; proof: string | undefined }
): Promise<ResolveOutcome> {
  if (!isCareTicketsEnabled()) return 'none'
  const live = await tx.$queryRaw<{ id: string; owner_user_id: string | null }[]>`
    SELECT id::text AS id, owner_user_id FROM platform.care_tickets
    WHERE session_id = ${input.sessionId}::uuid AND htx_code = ${input.htxCode} AND status = 'open' FOR UPDATE
  `
  if (!live[0]) return 'none'
  const proof = input.proof?.trim() ?? ''
  const length = Array.from(proof).length
  if (length < PROOF_MIN || length > PROOF_MAX) return 'evidence_required'
  const owner = live[0].owner_user_id ?? input.sessionAssignee ?? (input.actor.role === 'manager' ? input.actor.id : null)
  if (owner === null) return 'ticket_no_owner'
  const waiting = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM platform.staff_tasks WHERE care_ticket_id = ${live[0].id}::uuid AND needs_acceptance AND status <> 'done') AS ok
  `
  if (waiting[0]?.ok) return 'open_acceptance_task'
  await tx.$executeRaw`
    UPDATE platform.care_tickets
    SET status = 'closed', close_kind = 'resolved', closed_at = now(), closed_by = ${input.actor.id}, resolution_proof_vi = ${proof}, owner_user_id = ${owner}, updated_at = now()
    WHERE id = ${live[0].id}::uuid
  `
  await emitEvent(tx, {
    topic: 'care.ticket.closed',
    htxCode: input.htxCode,
    subject: live[0].id,
    payload: { ticket_id: live[0].id, session_id: input.sessionId, close_kind: 'resolved' },
  })
  return 'ok'
}

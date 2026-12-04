// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import type { TicketView } from '@/application/care/ConversationService'
import { businessMinutesBetween, careSlaState, type CareSlaTicket, type SlaClock } from '@/domain/care/care-sla'
import { ConflictError, NotFoundError, UnprocessableError, ValidationError } from '@/domain/errors'
import { toTicketView, type TicketRow } from '@/infrastructure/db/care/PostgresCareTicketReader'
import { emitEvent } from '@/infrastructure/db/outbox/emit-event'
import { HANDOFF_REASONS, type HandoffReason } from '@/domain/agent/chat-session'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { prisma } from '@/infrastructure/db/prisma.client'

type Tx = Prisma.TransactionClient

export const PAUSE_REASON_CODES = ['waiting_customer', 'waiting_third_party', 'waiting_internal', 'other'] as const
export const REOPEN_REASON_CODES = ['not_resolved', 'customer_returned', 'closed_by_mistake', 'other'] as const
export const LIST_PAGE_SIZE = 50
/** The `sla` filter is computed in TypeScript, so one request looks at no more than this many open tickets (oldest first). */
export const SLA_SCAN_LIMIT = 500
export const STATS_MAX_DAYS = 92
const STATS_ROW_LIMIT = 20000

type Actor = { id: string; role: 'manager' | 'officer' }
type Row = TicketRow & { session_id: string; paused_business_minutes: number; db_now: Date }
export type TicketListItem = TicketView & {
  sessionId: string
  sla: { response: SlaClock; resolution: SlaClock }
  dataStatus: DataProvenance | null
  /** The session's handoff reason; null when it has none. */
  topic: HandoffReason | null
  channel: string
  /** The label the conversations list shows ("Khách #xxxx" from the session id); never the customer's channel id. */
  customerLabel: string
  /** A missing score is null, never 0. */
  csat: { askedAt: string | null; score: number | null }
}
export type TopicFilter = HandoffReason | 'none'
export type ListFilter = { status: 'open' | 'closed'; sla?: 'warning' | 'breached'; topic?: TopicFilter; ownerUserId?: string; cursor: number }

const COLUMN_LIST = ['id::text AS id', 'session_id::text AS session_id', 'status', 'owner_user_id', 'opened_at', 'first_response_at', 'close_kind', 'closed_at', 'resolution_proof_vi',
  'reopen_count', 'previous_ticket_id::text AS previous_ticket_id', 'paused_at', 'paused_business_minutes']
const COLUMNS = Prisma.raw(COLUMN_LIST.join(', '))
/** The same columns qualified with the ticket alias `t`, for the queries that join the session. */
const T_COLUMNS = Prisma.raw(COLUMN_LIST.map((c) => `t.${c}`).join(', '))

/** The conversation label of `sessionView` (application/care/conversation-view.ts): the same rule, so the queue and the conversations list agree. */
export const customerLabelOf = (sessionId: string): string => `Khách #${sessionId.replace(/-/g, '').slice(0, 4)}`

/** The topic condition on the joined session `s`; it runs in SQL, so before every limit. */
const topicCondition = (topic: TopicFilter | undefined) =>
  topic === undefined ? Prisma.empty : topic === 'none' ? Prisma.sql`AND s.handoff_reason IS NULL` : Prisma.sql`AND s.handoff_reason = ${topic}`
export const isTopicFilter = (v: string): v is TopicFilter => v === 'none' || (HANDOFF_REASONS as readonly string[]).includes(v)

function slaOf(r: Row, now: Date) {
  const t: CareSlaTicket = { openedAt: r.opened_at, firstResponseAt: r.first_response_at, pausedAt: r.paused_at, pausedBusinessMinutes: r.paused_business_minutes, closedAt: r.closed_at, closeKind: r.close_kind }
  return careSlaState(t, now)
}

function codeOf(codes: readonly string[], value: unknown): string {
  if (typeof value !== 'string' || !codes.includes(value)) throw new UnprocessableError('REASON_CODE_REQUIRED', 'Cần chọn một lý do trong danh sách.')
  return value
}

export class PostgresCareTicketOps {
  /** One transaction: the ticket row locked by id and cooperative, the change, the audit row and the event. Null ticket is a 404. */
  private async act(htxCode: string, ticketId: string, actor: Actor, action: string, run: (tx: Tx, row: Row) => Promise<Record<string, unknown>>): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actor.id}`}, true)`
      const rows = await tx.$queryRaw<Row[]>`SELECT ${COLUMNS}, now() AS db_now FROM platform.care_tickets WHERE id = ${ticketId}::uuid AND htx_code = ${htxCode} FOR UPDATE`
      if (!rows[0]) throw new NotFoundError('Không tìm thấy phiếu.')
      // As the close route: an officer acts only on their own ticket (answered the same way), a manager on any ticket of the cooperative.
      if (actor.role !== 'manager' && rows[0].owner_user_id !== actor.id) throw new ConflictError('care_session_not_yours', 'Phiên đang do cán bộ khác phụ trách.')
      const details = await run(tx, rows[0])
      await emitEvent(tx, { topic: action, htxCode, subject: ticketId, payload: { ticket_id: ticketId, ...details } })
      await tx.$executeRaw`
        SELECT audit.record_event('web', ${action}, ${ticketId}, ${JSON.stringify({ actor: actor.id, ticket_id: ticketId, ...details })}::jsonb)
      `
    })
  }

  async pause(htxCode: string, ticketId: string, actor: Actor, reasonCode: unknown): Promise<void> {
    const code = codeOf(PAUSE_REASON_CODES, reasonCode)
    await this.act(htxCode, ticketId, actor, 'care.ticket.paused', async (tx, row) => {
      if (row.status !== 'open' || row.paused_at !== null) throw new ConflictError('TICKET_TRANSITION', 'Phiếu không ở trạng thái cho phép tạm dừng.')
      await tx.$executeRaw`UPDATE platform.care_tickets SET paused_at = now(), updated_at = now() WHERE id = ${ticketId}::uuid AND htx_code = ${htxCode}`
      return { reason_code: code }
    })
  }

  async resume(htxCode: string, ticketId: string, actor: Actor): Promise<void> {
    await this.act(htxCode, ticketId, actor, 'care.ticket.resumed', async (tx, row) => {
      if (row.status !== 'open' || row.paused_at === null) throw new ConflictError('TICKET_TRANSITION', 'Phiếu không đang tạm dừng.')
      const minutes = businessMinutesBetween(row.paused_at, row.db_now)
      await tx.$executeRaw`
        UPDATE platform.care_tickets SET paused_at = NULL, paused_business_minutes = paused_business_minutes + ${minutes}, updated_at = now()
        WHERE id = ${ticketId}::uuid AND htx_code = ${htxCode}
      `
      return { by: 'staff', paused_minutes: minutes }
    })
  }

  /** Only a `resolved` ticket reopens, and only when its session has no other live ticket. The owner stays; the answer, pause, close and proof columns are cleared (the guard allows exactly this). */
  async reopen(htxCode: string, ticketId: string, actor: Actor, reasonCode: unknown): Promise<void> {
    const code = codeOf(REOPEN_REASON_CODES, reasonCode)
    await this.act(htxCode, ticketId, actor, 'care.ticket.reopened', async (tx, row) => {
      if (row.status !== 'closed' || row.close_kind !== 'resolved') throw new ConflictError('TICKET_TRANSITION', 'Chỉ phiếu đã giải quyết mới mở lại được.')
      const other = await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM platform.care_tickets WHERE session_id = ${row.session_id}::uuid AND htx_code = ${htxCode} AND status = 'open') AS ok
      `
      if (other[0]?.ok) throw new ConflictError('TICKET_ALREADY_OPEN', 'Phiên này đang có một phiếu khác còn mở.')
      try {
        await tx.$executeRaw`
          UPDATE platform.care_tickets
          SET status = 'open', reopen_count = reopen_count + 1, reopen_reason_code = ${code}, opened_at = now(), first_response_at = NULL,
              paused_at = NULL, paused_business_minutes = 0, closed_at = NULL, closed_by = NULL, close_kind = NULL, resolution_proof_vi = NULL, updated_at = now()
          WHERE id = ${ticketId}::uuid AND htx_code = ${htxCode}
        `
      } catch (error) {
        // Two reopens racing on one session: the one-live-ticket index refuses the second.
        if (String(error).includes('care_tickets_one_live_per_session')) throw new ConflictError('TICKET_ALREADY_OPEN', 'Phiên này đang có một phiếu khác còn mở.')
        throw error
      }
      return { reason_code: code, reopen_count: row.reopen_count + 1 }
    })
  }

  /**
   * Tickets of the cooperative: open ones oldest first, closed ones newest first, 50 a page, `cursor` is the position already seen. With `sla` only the
   * open tickets whose response or resolution clock is in that state are kept; they are scanned oldest first, at most SLA_SCAN_LIMIT per request.
   */
  async list(htxCode: string, filter: ListFilter): Promise<{ items: TicketListItem[]; nextCursor: string | null }> {
    const now = new Date()
    const open = filter.status === 'open'
    const scan = filter.sla !== undefined ? SLA_SCAN_LIMIT : LIST_PAGE_SIZE + 1
    const order = open ? Prisma.sql`t.opened_at ASC, t.id ASC` : Prisma.sql`t.closed_at DESC, t.id DESC`
    const owner = filter.ownerUserId === undefined ? Prisma.empty : Prisma.sql`AND t.owner_user_id = ${filter.ownerUserId}`
    // The session is joined on its id and the cooperative: one row per ticket, never another cooperative's session.
    const rows = await prisma.$queryRaw<(Row & { data_status: string | null; feedback_asked_at: Date | null; csat_score: number | null; handoff_reason: string | null; channel: string })[]>`
      SELECT ${T_COLUMNS}, t.data_status, t.feedback_asked_at, t.csat_score, s.handoff_reason, s.channel
      FROM platform.care_tickets t JOIN platform.chat_sessions s ON s.id = t.session_id AND s.htx_code = t.htx_code
      WHERE t.htx_code = ${htxCode} AND t.status = ${filter.status} ${owner} ${topicCondition(filter.topic)}
      ORDER BY ${order} LIMIT ${scan} OFFSET ${filter.cursor}
    `
    const items: TicketListItem[] = []
    let consumed = 0
    for (const r of rows) {
      if (items.length === LIST_PAGE_SIZE) break
      consumed++
      const sla = slaOf(r, now)
      if (filter.sla && !(sla.response.state === filter.sla || sla.resolution.state === filter.sla)) continue
      items.push({
        ...toTicketView(r), sessionId: r.session_id, sla, dataStatus: isDataProvenance(r.data_status) ? r.data_status : null,
        topic: (HANDOFF_REASONS as readonly (string | null | undefined)[]).includes(r.handoff_reason) ? (r.handoff_reason as HandoffReason) : null,
        channel: r.channel, customerLabel: customerLabelOf(r.session_id),
        csat: { askedAt: r.feedback_asked_at ? r.feedback_asked_at.toISOString() : null, score: r.csat_score ?? null },
      })
    }
    const more = consumed < rows.length || (filter.sla !== undefined && rows.length === SLA_SCAN_LIMIT)
    return { items, nextCursor: more ? String(filter.cursor + consumed) : null }
  }

  /**
   * The queue header: open tickets per topic (exact, counted in SQL) and how many are warning or breached on each clock (the oldest SLA_SCAN_LIMIT open
   * tickets only; `partial` says the scan was cut). Counts only: no average, no percentage, no score.
   */
  async summary(htxCode: string) {
    const now = new Date()
    const [groups, rows] = await Promise.all([
      prisma.$queryRaw<{ topic: string | null; n: number; synthetic: boolean | null; unknown: boolean | null }[]>`
        SELECT s.handoff_reason AS topic, count(*)::int AS n, bool_or(t.data_status = 'synthetic') AS synthetic,
               bool_or(t.data_status IS NULL OR t.data_status = 'insufficient_evidence') AS unknown
        FROM platform.care_tickets t JOIN platform.chat_sessions s ON s.id = t.session_id AND s.htx_code = t.htx_code
        WHERE t.htx_code = ${htxCode} AND t.status = 'open' GROUP BY s.handoff_reason
      `,
      prisma.$queryRaw<Row[]>`
        SELECT ${COLUMNS} FROM platform.care_tickets WHERE htx_code = ${htxCode} AND status = 'open' ORDER BY opened_at ASC, id ASC LIMIT ${SLA_SCAN_LIMIT + 1}
      `,
    ])
    const byTopic: Record<TopicFilter, number> = { none: 0, complaint: 0, health: 0, needs_human: 0, timeout: 0, guard_refused: 0, send_failed: 0, staff_takeover: 0 }
    for (const g of groups) byTopic[g.topic !== null && isTopicFilter(g.topic) ? g.topic : 'none'] += Number(g.n)
    const scanned = rows.slice(0, SLA_SCAN_LIMIT)
    const sla = { response: { warning: 0, breached: 0 }, resolution: { warning: 0, breached: 0 } }
    for (const r of scanned) {
      const { response, resolution } = slaOf(r, now)
      if (response.state === 'warning' || response.state === 'breached') sla.response[response.state]++
      if (resolution.state === 'warning' || resolution.state === 'breached') sla.resolution[resolution.state]++
    }
    const open = groups.reduce((n, g) => n + Number(g.n), 0)
    const dataStatus = groups.some((g) => g.synthetic) ? ('synthetic' as const) : open === 0 || groups.some((g) => g.unknown) ? ('insufficient_evidence' as const) : ('real' as const)
    return { open, byTopic, sla, scanned: scanned.length, partial: rows.length > SLA_SCAN_LIMIT, dataStatus }
  }

  /** The manager's numbers for tickets opened in [from, to), Vietnam days. The CSAT average counts only scores that exist. */
  async stats(htxCode: string, from: string, to: string) {
    const start = vnDay(from)
    const end = vnDay(to)
    if (!(end > start) || (end.getTime() - start.getTime()) / 86_400_000 > STATS_MAX_DAYS) throw new ValidationError(`Khoảng ngày phải từ 1 đến ${STATS_MAX_DAYS} ngày.`)
    const rows = await prisma.$queryRaw<(Row & { feedback_asked_at: Date | null; csat_score: number | null; data_status: string | null })[]>`
      SELECT ${COLUMNS}, feedback_asked_at, csat_score, data_status FROM platform.care_tickets
      WHERE htx_code = ${htxCode} AND opened_at >= ${start} AND opened_at < ${end} ORDER BY opened_at ASC LIMIT ${STATS_ROW_LIMIT}
    `
    const now = new Date()
    const tickets = { opened: rows.length, open: 0, resolved: 0, released: 0, sourceClosed: 0 }
    const responseSla = { met: 0, breached: 0, pending: 0 }
    const resolutionSla = { met: 0, breached: 0, pending: 0, paused: 0 }
    const distribution: Record<'1' | '2' | '3' | '4' | '5', number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }
    let asked = 0
    let responded = 0
    let sum = 0
    let synthetic = false
    for (const r of rows) {
      if (r.status === 'open') tickets.open++
      else if (r.close_kind === 'resolved') tickets.resolved++
      else if (r.close_kind === 'released') tickets.released++
      else tickets.sourceClosed++
      const { response, resolution } = slaOf(r, now)
      if (response.state === 'met') responseSla.met++
      else if (response.state === 'breached') responseSla.breached++
      else if (response.state !== 'not_applicable') responseSla.pending++
      if (resolution.state === 'met') resolutionSla.met++
      else if (resolution.state === 'breached') resolutionSla.breached++
      else if (resolution.state === 'paused') resolutionSla.paused++
      else if (resolution.state !== 'not_applicable') resolutionSla.pending++
      if (r.feedback_asked_at) asked++
      if (r.csat_score !== null) {
        responded++
        sum += r.csat_score
        distribution[String(r.csat_score) as keyof typeof distribution]++
      }
      if (r.data_status === 'synthetic') synthetic = true
    }
    return {
      window: { from, to, tz: 'Asia/Ho_Chi_Minh' },
      tickets,
      responseSla,
      resolutionSla,
      csat: { asked, responded, responseRate: asked === 0 ? null : responded / asked, average: responded === 0 ? null : sum / responded, distribution },
      dataStatus: synthetic ? ('synthetic' as const) : responded === 0 ? ('insufficient_evidence' as const) : ('real' as const),
    }
  }

  /** A customer's bare digit after the ask: the newest ticket of one of their own sessions asked within 7 days and not yet scored takes the score (once). Null when nothing is pending. */
  async recordCsat(channel: string, externalUserId: string, score: number): Promise<string | null> {
    return prisma.$transaction(async (tx) => {
      const done = await tx.$queryRaw<{ id: string; htx_code: string }[]>`
        UPDATE platform.care_tickets t SET csat_score = ${score}, csat_recorded_at = now(), updated_at = now()
        FROM (SELECT t2.id, t2.htx_code FROM platform.care_tickets t2
              JOIN platform.chat_sessions s ON s.id = t2.session_id AND s.htx_code = t2.htx_code
              WHERE s.channel = ${channel} AND s.external_user_id = ${externalUserId}
                AND t2.feedback_asked_at > now() - interval '7 days' AND t2.csat_score IS NULL
              ORDER BY t2.feedback_asked_at DESC LIMIT 1 FOR UPDATE OF t2) pick
        WHERE t.id = pick.id AND t.htx_code = pick.htx_code AND t.csat_score IS NULL
        RETURNING t.id::text AS id, t.htx_code
      `
      if (!done[0]) return null
      await emitEvent(tx, { topic: 'care.ticket.feedback_recorded', htxCode: done[0].htx_code, subject: done[0].id, payload: { ticket_id: done[0].id, score } })
      return done[0].htx_code
    })
  }
}

/** Midnight of a `YYYY-MM-DD` day in Vietnam time. */
function vnDay(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ValidationError('Ngày phải có dạng YYYY-MM-DD.')
  const d = new Date(`${day}T00:00:00+07:00`)
  if (Number.isNaN(d.getTime())) throw new ValidationError('Ngày không hợp lệ.')
  return d
}

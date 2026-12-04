/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when CARE_TICKETS_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   CARE_TICKETS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/care-ticket-sla-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code, so rows of other tests do not matter.

export {}

const url = process.env.CARE_TICKETS_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('CARE_TICKETS_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

// Only the role of the caller comes from here; every other module is the real one.
const mockRole = { current: 'manager' }
jest.mock('@/lib/api/tenant', () => ({
  requireTenant: async () => ({ userId: 'mgr-1', role: mockRole.current, htxCode: (globalThis as { __htx?: string }).__htx ?? 'NONE', htxProfileId: 'p' }),
}))

maybe('care ticket SLA, reopen and satisfaction on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let writer: import('@/infrastructure/db/care/PostgresCareReplyWriter').PostgresCareReplyWriter
  let conversations: import('@/application/care/ConversationService').ConversationService
  let ops: import('@/infrastructure/db/care/PostgresCareTicketOps').PostgresCareTicketOps
  let sessionRepo: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let ticketSql: typeof import('@/infrastructure/db/care/care-ticket-sql')

  const PREFIX = `CS${String(Date.now()).slice(-5)}`
  let n = 0
  const newHtx = () => `${PREFIX}${++n}`
  const officer = { id: 'off-1', role: 'officer' as const }
  const PROOF = 'Đã gọi lại khách và xử lý xong'
  const rejectsWith = (run: Promise<unknown>, sqlstate: string, text?: string) => expect(run).rejects.toThrow(new RegExp(`${sqlstate}[\\s\\S]*${text ?? ''}`))

  const newSession = async (htx: string, channel: 'telegram' | 'zalo' = 'telegram', externalUserId?: string) =>
    (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, last_message_at)
        VALUES (${htx}, ${channel}, ${externalUserId ?? String(2_000_000_000 + ++n)}, 'sales', 'open', now() - interval '3 days') RETURNING id::text AS id`
    )[0].id
  const externalIdOf = async (sessionId: string) => (await prisma.$queryRaw<{ e: string }[]>`SELECT external_user_id AS e FROM platform.chat_sessions WHERE id = ${sessionId}::uuid`)[0].e
  const rowOf = async (sessionId: string) =>
    (await prisma.$queryRaw<Record<string, unknown>[]>`SELECT to_jsonb(t) AS j FROM platform.care_tickets t WHERE session_id = ${sessionId}::uuid ORDER BY opened_at DESC LIMIT 1`)[0].j as Record<string, unknown>
  const closedTicket = async (channel: 'telegram' | 'zalo' = 'telegram', sameHtx?: string) => {
    const htx = sameHtx ?? newHtx()
    const id = await newSession(htx, channel)
    await writer.takeOver(htx, id, officer)
    await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em đang xử lý' })
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    return { htx, id, ticketId: (await rowOf(id)).id as string }
  }
  const asks = (htx: string) => prisma.$queryRaw<{ text: string }[]>`SELECT text FROM platform.telegram_outbox WHERE htx_code = ${htx} AND text LIKE '%hài lòng ở mức nào%'`
  const events = (topic: string, ticketId: string) => prisma.$queryRaw<{ payload: Record<string, unknown> }[]>`SELECT payload FROM core.outbox WHERE topic = ${topic} AND subject = ${ticketId}`
  const vnDay = (offsetDays: number) => new Date(Date.now() + 7 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10)
  const todayWindow = () => ({ from: vnDay(-1), to: vnDay(2) })
  const tryUpdate = (sessionId: string, set: string) => prisma.$executeRawUnsafe(`UPDATE platform.care_tickets SET ${set} WHERE session_id = '${sessionId}'::uuid`)
  const asManager = (htx: string) => {
    mockRole.current = 'manager'
    ;(globalThis as { __htx?: string }).__htx = htx
  }

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresChatSessionRepository } = require('@/infrastructure/db/agent/PostgresChatSessionRepository')
    const { PostgresCareReplyWriter } = require('@/infrastructure/db/care/PostgresCareReplyWriter')
    const { PostgresCareTicketReader } = require('@/infrastructure/db/care/PostgresCareTicketReader')
    const { PostgresCareTicketOps } = require('@/infrastructure/db/care/PostgresCareTicketOps')
    const { ConversationService } = require('@/application/care/ConversationService')
    const { ChatSessionService } = require('@/application/agent/session/ChatSessionService')
    ticketSql = require('@/infrastructure/db/care/care-ticket-sql')
    writer = new PostgresCareReplyWriter()
    sessionRepo = new PostgresChatSessionRepository()
    ops = new PostgresCareTicketOps()
    conversations = new ConversationService({ sessions: new ChatSessionService(new PostgresChatSessionRepository()), staffReplies: writer, actions: writer, tickets: new PostgresCareTicketReader() })
  })
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
    mockRole.current = 'manager'
  })
  afterAll(async () => {
    delete process.env.DXOS_CARE_TICKETS
    const like = `${PREFIX}%`
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.care_tickets WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.chat_messages WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.telegram_outbox WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code LIKE ${like}`
    await prisma.$disconnect()
  })

  describe('the satisfaction ask', () => {
    it('resolved close enqueues one CSAT ask; a double click enqueues nothing more', async () => {
      const { htx, id, ticketId } = await closedTicket()
      const first = await asks(htx)
      expect(first).toHaveLength(1)
      expect(first[0].text).toBe(ticketSql.CSAT_ASK_TEXT(htx)) // no profile row in this database: the code stands in for the name
      expect((await rowOf(id)).feedback_asked_at).not.toBeNull()
      await conversations.close(htx, id, officer, { resolutionProofVi: PROOF }).catch(() => undefined) // the second click
      expect(await asks(htx)).toHaveLength(1)
      // One ask per ticket for ever: a reopen and a second resolved close do not ask again.
      await ops.reopen(htx, ticketId, officer, 'not_resolved')
      await prisma.$transaction((tx) => ticketSql.resolveLiveTicket(tx, { htxCode: htx, sessionId: id, sessionAssignee: 'off-1', actor: officer, proof: PROOF }))
      expect((await rowOf(id)).status).toBe('closed')
      expect(await asks(htx)).toHaveLength(1)
    })

    it('an opted-out customer gets no ask', async () => {
      const htx = newHtx()
      const id = await newSession(htx)
      await writer.takeOver(htx, id, officer)
      await prisma.$executeRaw`UPDATE platform.chat_sessions SET care_opt_out = true WHERE id = ${id}::uuid`
      await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
      expect(await asks(htx)).toHaveLength(0)
      expect((await rowOf(id)).feedback_asked_at).toBeNull()
    })

    it('a Zalo ticket gets no ask', async () => {
      const { htx, id } = await closedTicket('zalo')
      expect(await asks(htx)).toHaveLength(0)
      expect((await rowOf(id)).feedback_asked_at).toBeNull()
    })
  })

  describe('the score', () => {
    it('"5" after the ask records 5 once; a second "3" is ignored', async () => {
      const { htx, id, ticketId } = await closedTicket()
      const customer = await externalIdOf(id)
      expect(await ops.recordCsat('telegram', customer, 5)).toBe(htx)
      expect(await ops.recordCsat('telegram', customer, 3)).toBeNull()
      expect(await rowOf(id)).toMatchObject({ csat_score: 5 })
      const recorded = await events('care.ticket.feedback_recorded', ticketId)
      expect(recorded).toHaveLength(1)
      expect(recorded[0].payload).toEqual({ ticket_id: ticketId, score: 5 })
    })

    it('a digit from another customer, with no ask pending or after 7 days takes no ticket', async () => {
      const { id } = await closedTicket()
      expect(await ops.recordCsat('telegram', '9999999999', 4)).toBeNull()
      expect(await ops.recordCsat('zalo', await externalIdOf(id), 4)).toBeNull()
      await prisma.$executeRaw`UPDATE platform.care_tickets SET feedback_asked_at = now() - interval '8 days' WHERE session_id = ${id}::uuid`
      expect(await ops.recordCsat('telegram', await externalIdOf(id), 4)).toBeNull()
      expect((await rowOf(id)).csat_score).toBeNull()
    })

    it('no reply leaves NULL and stats average ignores it', async () => {
      const a = await closedTicket()
      const b = await closedTicket('telegram', a.htx)
      await ops.recordCsat('telegram', await externalIdOf(a.id), 4)
      const out = await ops.stats(a.htx, todayWindow().from, todayWindow().to)
      expect(out.tickets.resolved).toBe(2)
      expect(out.csat).toMatchObject({ asked: 2, responded: 1, average: 4, responseRate: 0.5 })
      expect(out.csat.distribution).toEqual({ '1': 0, '2': 0, '3': 0, '4': 1, '5': 0 })
      expect((await rowOf(b.id)).csat_score).toBeNull()
    })

    it('stats with no responses is insufficient_evidence', async () => {
      const { htx } = await closedTicket()
      const out = await ops.stats(htx, todayWindow().from, todayWindow().to)
      expect(out.csat).toMatchObject({ asked: 1, responded: 0, average: null, responseRate: 0 })
      expect(out.dataStatus).toBe('insufficient_evidence')
      const empty = await ops.stats(newHtx(), todayWindow().from, todayWindow().to)
      expect(empty.csat).toMatchObject({ asked: 0, responseRate: null, average: null })
      expect(empty.tickets).toEqual({ opened: 0, open: 0, resolved: 0, released: 0, sourceClosed: 0 })
    })
  })

  describe('pause, resume and reopen', () => {
    it('pause stops the resolution clock, resume adds the business minutes, both leave audit and events without text', async () => {
      const htx = newHtx()
      const id = await newSession(htx)
      await writer.takeOver(htx, id, officer)
      const ticketId = (await rowOf(id)).id as string
      await ops.pause(htx, ticketId, officer, 'waiting_customer')
      expect((await rowOf(id)).paused_at).not.toBeNull()
      await expect(ops.pause(htx, ticketId, officer, 'other')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' })
      await prisma.$executeRaw`UPDATE platform.care_tickets SET paused_at = now() - interval '2 days' WHERE id = ${ticketId}::uuid`
      await ops.resume(htx, ticketId, officer)
      const after = await rowOf(id)
      expect(after.paused_at).toBeNull()
      expect(after.paused_business_minutes as number).toBeGreaterThan(0)
      const paused = await events('care.ticket.paused', ticketId)
      expect(paused[0].payload).toEqual({ ticket_id: ticketId, reason_code: 'waiting_customer' })
      expect(await events('care.ticket.resumed', ticketId)).toHaveLength(1)
      const audit = await prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE op = 'care.ticket.paused' AND row_id = ${ticketId}`
      expect(audit).toHaveLength(1)
      expect(audit[0].new_data).toEqual({ actor: 'off-1', ticket_id: ticketId, reason_code: 'waiting_customer' })
    })

    it('a customer message resumes a paused ticket', async () => {
      const htx = newHtx()
      const id = await newSession(htx)
      await writer.takeOver(htx, id, officer)
      const ticketId = (await rowOf(id)).id as string
      await ops.pause(htx, ticketId, officer, 'waiting_customer')
      await prisma.$transaction((tx) => ticketSql.resumeOnCustomerMessage(tx, htx, id))
      expect((await rowOf(id)).paused_at).toBeNull()
      expect((await events('care.ticket.resumed', ticketId))[0].payload).toEqual({ ticket_id: ticketId, by: 'customer_message' })
    })

    it('reopen without a reason code is 422; with one keeps history in audit rows', async () => {
      const { htx, id, ticketId } = await closedTicket()
      for (const code of [undefined, '', 'because I said so']) await expect(ops.reopen(htx, ticketId, officer, code)).rejects.toMatchObject({ code: 'REASON_CODE_REQUIRED' })
      expect((await rowOf(id)).status).toBe('closed')
      await ops.reopen(htx, ticketId, officer, 'customer_returned')
      expect(await rowOf(id)).toMatchObject({
        status: 'open', reopen_count: 1, reopen_reason_code: 'customer_returned', owner_user_id: 'off-1', first_response_at: null, paused_at: null, paused_business_minutes: 0,
        closed_at: null, closed_by: null, close_kind: null, resolution_proof_vi: null,
      })
      const history = await prisma.$queryRaw<{ op: string; old_data: Record<string, unknown> | null }[]>`
        SELECT op, old_data FROM audit.events WHERE table_name = 'care_tickets' AND row_id = ${ticketId} AND op = 'UPDATE' ORDER BY id`
      const reopenRow = history.at(-1)!
      expect(reopenRow.old_data).toMatchObject({ status: 'closed', close_kind: 'resolved', closed_by: 'off-1', owner_user_id: 'off-1' })
      expect(reopenRow.old_data?.resolution_proof_vi).toBe('<redacted>') // the audit trigger keeps the old values of every column but the proof
      expect((await events('care.ticket.reopened', ticketId))[0].payload).toEqual({ ticket_id: ticketId, reason_code: 'customer_returned', reopen_count: 1 })
    })

    it('reopen when the session has another live ticket is 409', async () => {
      const { htx, id, ticketId } = await closedTicket()
      await prisma.$executeRaw`UPDATE platform.chat_sessions SET status = 'handed_off', handed_off_at = now() WHERE id = ${id}::uuid`
      await prisma.$transaction((tx) => ticketSql.openLiveTicket(tx, htx, id, 'off-1'))
      expect(await prisma.$queryRaw`SELECT 1 FROM platform.care_tickets WHERE session_id = ${id}::uuid AND status = 'open'`).toHaveLength(1)
      await expect(ops.reopen(htx, ticketId, officer, 'not_resolved')).rejects.toMatchObject({ code: 'TICKET_ALREADY_OPEN' })
      expect(await prisma.$queryRaw`SELECT 1 FROM platform.care_tickets WHERE id = ${ticketId}::uuid AND status = 'closed'`).toHaveLength(1)
    })

    it('only a resolved ticket reopens', async () => {
      const htx = newHtx()
      const id = await newSession(htx)
      await writer.takeOver(htx, id, officer)
      const ticketId = (await rowOf(id)).id as string
      await expect(ops.reopen(htx, ticketId, officer, 'other')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' }) // still open
      await writer.release(htx, id, officer)
      await expect(ops.reopen(htx, ticketId, officer, 'other')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' }) // released
    })
  })

  describe('the list and the cooperative', () => {
    it('farmer 403, other cooperative 404', async () => {
      const { htx, id, ticketId } = await closedTicket()
      const { POST: pause } = require('@/app/api/care/tickets/[id]/pause/route')
      const { GET: list } = require('@/app/api/care/tickets/route')
      const { GET: stats } = require('@/app/api/care/tickets/stats/route')
      const ctx = { params: Promise.resolve({ id: ticketId }) }
      const body = JSON.stringify({ reason_code: 'other' })
      asManager(htx)
      mockRole.current = 'farmer'
      expect((await pause(new Request('http://web/x', { method: 'POST', body }), ctx)).status).toBe(403)
      expect((await list(new Request('http://web/x'))).status).toBe(403)
      mockRole.current = 'officer'
      expect((await stats(new Request(`http://web/x?from=${todayWindow().from}&to=${todayWindow().to}`))).status).toBe(403)
      asManager(newHtx()) // another cooperative's manager
      expect((await pause(new Request('http://web/x', { method: 'POST', body }), ctx)).status).toBe(404)
      await expect(ops.reopen(`${htx}X`, ticketId, officer, 'other')).rejects.toMatchObject({ name: 'NotFoundError' })
      const mine = await ops.list(`${htx}X`, { status: 'closed', cursor: 0 })
      expect(mine.items).toEqual([])
      expect((await ops.list(htx, { status: 'closed', cursor: 0 })).items.map((i) => i.id)).toContain(ticketId)
      expect(id).toBeTruthy()
    })

    it('the sla filter keeps an old ticket and drops a fresh one', async () => {
      const htx = newHtx()
      const oldId = await newSession(htx)
      const freshId = await newSession(htx)
      await writer.takeOver(htx, oldId, officer)
      await writer.takeOver(htx, freshId, officer)
      await prisma.$executeRaw`UPDATE platform.care_tickets SET opened_at = now() - interval '20 days' WHERE session_id = ${oldId}::uuid`
      const out = await ops.list(htx, { status: 'open', sla: 'breached', cursor: 0 })
      expect(out.items.map((i) => i.sessionId)).toEqual([oldId])
      expect(out.items[0].sla.response.state).toBe('breached')
    })
  })

  describe('the guard: one test per rule, DX409 and the row unchanged', () => {
    const REOPEN = "status = 'open', closed_at = NULL, close_kind = NULL, reopen_count = 1, reopen_reason_code = 'other'"

    it.each([
      ['the owner', "owner_user_id = 'someone-else'"],
      ['source_channel', "source_channel = 'zalo'"],
      ['source_id', "source_id = 'changed-1'"],
      ['previous_ticket_id', 'previous_ticket_id = id'],
      ['data_status', "data_status = 'real'"],
      ['feedback_asked_at', "feedback_asked_at = now() - interval '1 day'"],
      ['csat_score and csat_recorded_at', 'csat_score = 4, csat_recorded_at = now()'],
    ])('a reopen refuses a change of %s', async (_what, extra) => {
      const { id } = await closedTicket()
      const before = await rowOf(id)
      await rejectsWith(tryUpdate(id, `${REOPEN}, ${extra}`), 'DX409', 'reopen may change only')
      expect(await rowOf(id)).toEqual(before)
    })

    it.each([
      ['first_response_at to a time', 'first_response_at = now()'],
      ['paused_at to a time', 'paused_at = now()'],
      ['paused_business_minutes to a number', 'paused_business_minutes = 5'],
      ['closed_by to another person', "closed_by = 'someone-else'"],
      ['the proof to other text', "resolution_proof_vi = 'một lời giải quyết khác hẳn'"],
    ])('a reopen refuses %s (only emptying them is a reopen)', async (_what, extra) => {
      const { id } = await closedTicket()
      const before = await rowOf(id)
      await rejectsWith(tryUpdate(id, `${REOPEN}, ${extra}`), 'DX409', 'reopen may change only')
      expect(await rowOf(id)).toEqual(before)
    })

    it('a reopen needs the count raised by one and a reason code', async () => {
      const { id } = await closedTicket()
      const before = await rowOf(id)
      await rejectsWith(tryUpdate(id, "status = 'open', closed_at = NULL, close_kind = NULL, reopen_count = 2, reopen_reason_code = 'other'"), 'DX409', 'reopened')
      await rejectsWith(tryUpdate(id, "status = 'open', closed_at = NULL, close_kind = NULL, reopen_count = 1"), 'DX409', 'reopened')
      expect(await rowOf(id)).toEqual(before)
    })

    it('id and created_at never change, on an open or a closed ticket', async () => {
      const open = newHtx()
      const openId = await newSession(open)
      await writer.takeOver(open, openId, officer)
      const closed = await closedTicket()
      for (const sessionId of [openId, closed.id]) {
        const before = await rowOf(sessionId)
        await rejectsWith(tryUpdate(sessionId, 'id = gen_random_uuid()'), 'DX409', 'cannot change id or creation time')
        await rejectsWith(tryUpdate(sessionId, "created_at = now() - interval '30 days'"), 'DX409', 'cannot change id or creation time')
        expect(await rowOf(sessionId)).toEqual(before)
      }
    })

    it('csat_recorded_at cannot change once a score is set', async () => {
      const { id } = await closedTicket()
      await prisma.$executeRaw`UPDATE platform.care_tickets SET csat_score = 4, csat_recorded_at = now() WHERE session_id = ${id}::uuid`
      const before = await rowOf(id)
      await rejectsWith(tryUpdate(id, "csat_recorded_at = now() + interval '1 hour'"), 'DX409', 'already has a score')
      await rejectsWith(tryUpdate(id, 'csat_recorded_at = NULL'), 'DX409', 'already has a score')
      expect(await rowOf(id)).toEqual(before)
    })
  })
  describe('fix round 1', () => {
    const sessionJson = async (id: string) => (await prisma.$queryRaw<{ j: unknown }[]>`SELECT to_jsonb(s) AS j FROM platform.chat_sessions s WHERE id = ${id}::uuid`)[0].j
    const outboxCount = async (htx: string) => (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.telegram_outbox WHERE htx_code = ${htx}`)[0].n

    it('a reopened ticket is closed through the real close path: only the ticket changes, one closed event, no new Telegram row', async () => {
      const { htx, id, ticketId } = await closedTicket()
      await ops.reopen(htx, ticketId, officer, 'not_resolved')
      const sessionBefore = await sessionJson(id)
      const outboxBefore = await outboxCount(htx)
      const closedEventsBefore = (await events('care.ticket.closed', ticketId)).length
      const sessionAudit = async () => (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE op = 'care.session.close' AND row_id = ${id}`)[0].n
      const auditBefore = await sessionAudit()
      await conversations.close(htx, id, officer, { resolutionProofVi: 'Đã xử lý xong lần hai cho khách' })
      expect(await rowOf(id)).toMatchObject({ status: 'closed', close_kind: 'resolved', closed_by: 'off-1', owner_user_id: 'off-1', reopen_count: 1, resolution_proof_vi: 'Đã xử lý xong lần hai cho khách' })
      expect(await sessionJson(id)).toEqual(sessionBefore)
      expect(await sessionAudit()).toBe(auditBefore)
      expect((await events('care.ticket.closed', ticketId)).length).toBe(closedEventsBefore + 1)
      expect(await outboxCount(htx)).toBe(outboxBefore)
      expect(await asks(htx)).toHaveLength(1)
      // The same close needs the proof, and release and take-over stay refused on the closed session.
      await ops.reopen(htx, ticketId, officer, 'other')
      await expect(conversations.close(htx, id, officer)).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED' })
      await expect(conversations.release(htx, id, officer)).rejects.toMatchObject({ code: 'care_session_transition' })
      await expect(conversations.takeOver(htx, id, officer)).rejects.toMatchObject({ code: 'care_session_transition' })
    })

    it('owner, other officer, manager: pause, resume and reopen', async () => {
      const { htx, id, ticketId } = await closedTicket()
      const other = { id: 'off-2', role: 'officer' as const }
      await expect(ops.reopen(htx, ticketId, other, 'other')).rejects.toMatchObject({ code: 'care_session_not_yours' })
      expect((await rowOf(id)).status).toBe('closed')
      await ops.reopen(htx, ticketId, officer, 'other') // the owner
      await expect(ops.pause(htx, ticketId, other, 'other')).rejects.toMatchObject({ code: 'care_session_not_yours' })
      await ops.pause(htx, ticketId, { id: 'mgr-9', role: 'manager' }, 'other') // a manager, any ticket of the cooperative
      await expect(ops.resume(htx, ticketId, other)).rejects.toMatchObject({ code: 'care_session_not_yours' })
      await ops.resume(htx, ticketId, officer)
      expect((await rowOf(id)).paused_at).toBeNull()
    })

    it('an erased customer is opted out: resolving the open ticket sends no question and leaves feedback_asked_at NULL', async () => {
      const htx = newHtx()
      const id = await newSession(htx)
      await writer.takeOver(htx, id, officer)
      const customer = await externalIdOf(id)
      await sessionRepo.eraseForUser('telegram', { externalUserId: customer })
      const optedOut = await prisma.$queryRaw<{ care_opt_out: boolean; external_user_id: string }[]>`SELECT care_opt_out, external_user_id FROM platform.chat_sessions WHERE id = ${id}::uuid`
      expect(optedOut[0]).toEqual({ care_opt_out: true, external_user_id: customer }) // the chat id is kept, so the ask can match it
      await prisma.$transaction((tx) => ticketSql.resolveLiveTicket(tx, { htxCode: htx, sessionId: id, sessionAssignee: 'off-1', actor: officer, proof: PROOF }))
      expect((await rowOf(id)).status).toBe('closed')
      expect(await outboxCount(htx)).toBe(0)
      expect((await rowOf(id)).feedback_asked_at).toBeNull()
    })

    it('a reopen refuses to keep closed_at or close_kind (DX409) and leaves the row unchanged', async () => {
      for (const set of ["status = 'open', close_kind = NULL, reopen_count = 1, reopen_reason_code = 'other'", "status = 'open', closed_at = NULL, reopen_count = 1, reopen_reason_code = 'other'"]) {
        const { id } = await closedTicket()
        const before = await rowOf(id)
        await rejectsWith(tryUpdate(id, set), 'DX409', 'reopen may change only')
        expect(await rowOf(id)).toEqual(before)
      }
    })
    it('closing a reopened ticket whose session has no assignee: an officer who is not the owner is refused and nothing changes; the manager who owns it closes it', async () => {
      // The owner kept by a reopen is the manager; the session assignee is NULL (an automatic hand-off a manager took over and closed, here set directly: no trigger guards chat_sessions).
      // An officer who owns a ticket while the assignee is NULL cannot be reached through real calls (the owner only comes from the take-over, which also sets the assignee), so that case is the round-1 test above.
      const htx = newHtx()
      const id = await newSession(htx)
      const boss = { id: 'mgr-1', role: 'manager' as const }
      await writer.takeOver(htx, id, boss)
      await conversations.close(htx, id, boss, { resolutionProofVi: PROOF })
      await prisma.$executeRaw`UPDATE platform.chat_sessions SET assigned_to = NULL WHERE id = ${id}::uuid`
      const ticketId = (await rowOf(id)).id as string
      await ops.reopen(htx, ticketId, boss, 'other')
      const before = await rowOf(id)
      await expect(conversations.close(htx, id, { id: 'off-7', role: 'officer' }, { resolutionProofVi: PROOF })).rejects.toMatchObject({ code: 'care_session_not_yours' })
      expect(await rowOf(id)).toEqual(before)
      await conversations.close(htx, id, boss, { resolutionProofVi: PROOF })
      expect(await rowOf(id)).toMatchObject({ status: 'closed', close_kind: 'resolved', owner_user_id: 'mgr-1' })
      await ops.reopen(htx, ticketId, boss, 'other')
      await conversations.close(htx, id, boss, { resolutionProofVi: PROOF })
      expect((await rowOf(id)).status).toBe('closed')
    })
  })
})

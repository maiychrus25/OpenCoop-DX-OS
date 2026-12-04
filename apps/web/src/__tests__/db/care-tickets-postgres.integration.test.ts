/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when CARE_TICKETS_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   CARE_TICKETS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/care-tickets-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code, so rows of other tests do not matter.

export {}

const url = process.env.CARE_TICKETS_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('CARE_TICKETS_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('care tickets on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let sessions: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let tasks: import('@/infrastructure/db/agent/PostgresStaffTaskRepository').PostgresStaffTaskRepository
  let writer: import('@/infrastructure/db/care/PostgresCareReplyWriter').PostgresCareReplyWriter
  let reader: import('@/infrastructure/db/care/PostgresCareTicketReader').PostgresCareTicketReader
  let conversations: import('@/application/care/ConversationService').ConversationService
  let ticketSql: typeof import('@/infrastructure/db/care/care-ticket-sql')

  const PREFIX = `CT${String(Date.now()).slice(-5)}`
  let n = 0
  const newHtx = () => `${PREFIX}${++n}`
  const manager = { id: 'mgr-1', role: 'manager' as const }
  const officer = { id: 'off-1', role: 'officer' as const }
  const PROOF = 'Đã gọi lại khách và xử lý xong'
  // Prisma puts the SQLSTATE and the server message in the error text: ``Code: `23514` ... violates check constraint "name"``.
  const rejectsWith = (run: Promise<unknown>, sqlstate: string, constraint?: string) =>
    expect(run).rejects.toThrow(new RegExp(`${sqlstate}[\\s\\S]*${constraint ?? ''}`))

  const newSession = async (htx: string, status = 'open') =>
    (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, last_message_at)
        VALUES (${htx}, 'telegram', ${String(1_000_000_000 + ++n)}, 'sales', ${status}, ${status === 'handed_off' ? new Date() : null}, now() - interval '3 days') RETURNING id::text AS id`
    )[0].id
  const ticketsOf = (sessionId: string) =>
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT id::text AS id, status, owner_user_id, close_kind, closed_by, resolution_proof_vi, first_response_at, previous_ticket_id::text AS previous_ticket_id
      FROM platform.care_tickets WHERE session_id = ${sessionId}::uuid ORDER BY opened_at`
  const sessionStatus = async (id: string) => (await prisma.$queryRaw<{ status: string }[]>`SELECT status FROM platform.chat_sessions WHERE id = ${id}::uuid`)[0].status
  const countAll = async (htx: string) => (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.care_tickets WHERE htx_code = ${htx}`)[0].n
  const closeEvents = async (ticketId: string) =>
    prisma.$queryRaw<{ payload: Record<string, unknown> }[]>`SELECT payload FROM core.outbox WHERE topic = 'care.ticket.closed' AND subject = ${ticketId}`
  const newTask = (htx: string, sessionId: string, extra: object = {}) => ({
    htxCode: htx, proposalId: require('crypto').randomUUID() as string, titleVi: 'Gọi lại khách', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user' as const, assigneeRef: 'off-1',
    assigneeName: 'Cán bộ', sourceKind: 'care.handoff', sourceSessionId: sessionId, sourceProposalId: null, ...extra,
  })

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresChatSessionRepository } = require('@/infrastructure/db/agent/PostgresChatSessionRepository')
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const { PostgresCareReplyWriter } = require('@/infrastructure/db/care/PostgresCareReplyWriter')
    const { PostgresCareTicketReader } = require('@/infrastructure/db/care/PostgresCareTicketReader')
    const { ConversationService } = require('@/application/care/ConversationService')
    const { ChatSessionService } = require('@/application/agent/session/ChatSessionService')
    ticketSql = require('@/infrastructure/db/care/care-ticket-sql')
    sessions = new PostgresChatSessionRepository()
    tasks = new PostgresStaffTaskRepository()
    writer = new PostgresCareReplyWriter()
    reader = new PostgresCareTicketReader()
    conversations = new ConversationService({ sessions: new ChatSessionService(sessions), staffReplies: writer, actions: writer, tickets: reader })
  })
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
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

  it('a hand-off opens one ticket; reassigning and replaying the hand-off keep one', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    expect(await sessions.handOff(htx, id, null, 'needs_human')).not.toBeNull()
    let rows = await ticketsOf(id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'open', owner_user_id: null, close_kind: null })
    expect(await sessions.handOff(htx, id, null, 'needs_human')).toBeNull() // a replay is refused by the session
    expect(await sessions.handOff(htx, id, 'off-1', 'needs_human')).not.toBeNull() // the reassignment of an unassigned hand-off
    expect(await sessions.handOff(htx, id, 'off-1', 'needs_human')).toBeNull()
    rows = await ticketsOf(id)
    expect(rows).toHaveLength(1)
    expect(rows[0].owner_user_id).toBe('off-1')
    // The ticket function itself is idempotent for a session that is still in the same hand-off.
    await prisma.$transaction((tx) => ticketSql.openLiveTicket(tx, htx, id, 'off-1'))
    expect(await ticketsOf(id)).toHaveLength(1)
  })

  it('two concurrent hand-offs of one session write one ticket', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    const outcomes = await Promise.all([sessions.handOff(htx, id, 'off-1', 'needs_human'), sessions.handOff(htx, id, 'off-2', 'needs_human')])
    expect(outcomes.filter((o) => o !== null)).toHaveLength(1)
    expect(await ticketsOf(id)).toHaveLength(1)
    // Two transactions that both reach the ticket insert (a take-over racing an automatic hand-off): the unique index leaves one row.
    const other = await newSession(htx, 'handed_off')
    await Promise.all([1, 2].map(() => prisma.$transaction((tx) => ticketSql.openLiveTicket(tx, htx, other, null))))
    expect(await ticketsOf(other)).toHaveLength(1)
  })

  it('close without proof is 422 and changes nothing', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    for (const proof of [undefined, '', '   ', 'ngắn quá']) {
      await expect(conversations.close(htx, id, officer, { resolutionProofVi: proof })).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED' })
    }
    expect(await sessionStatus(id)).toBe('handed_off')
    const [ticket] = await ticketsOf(id)
    expect(ticket).toMatchObject({ status: 'open', close_kind: null })
    expect(await closeEvents(ticket.id as string)).toHaveLength(0)
    const audit = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE op = 'care.session.close' AND row_id = ${id}`
    expect(audit[0].n).toBe(0)
    // With evidence it resolves: the ticket, the session and one event with ids only.
    await conversations.close(htx, id, officer, { resolutionProofVi: `  ${PROOF}  ` })
    expect(await sessionStatus(id)).toBe('closed')
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'resolved', closed_by: 'off-1', resolution_proof_vi: PROOF })
    const events = await closeEvents(ticket.id as string)
    expect(events).toHaveLength(1)
    expect(events[0].payload).toEqual({ ticket_id: ticket.id, session_id: id, close_kind: 'resolved' })
    expect(JSON.stringify(events[0].payload)).not.toContain('xử lý xong')
  })

  it('close of an unowned ticket by an officer is 409', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await sessions.handOff(htx, id, null, 'needs_human')
    await expect(conversations.close(htx, id, officer, { resolutionProofVi: PROOF })).rejects.toMatchObject({ code: 'TICKET_NO_OWNER' })
    expect(await sessionStatus(id)).toBe('handed_off')
    await conversations.close(htx, id, manager, { resolutionProofVi: PROOF })
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'resolved', owner_user_id: 'mgr-1', closed_by: 'mgr-1' })
  })

  it('a resolved close needs closed_by (CHECK)', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await sessions.handOff(htx, id, 'off-1', 'needs_human')
    await rejectsWith(
      prisma.$executeRaw`UPDATE platform.care_tickets SET status = 'closed', close_kind = 'resolved', closed_at = now(), resolution_proof_vi = ${PROOF} WHERE session_id = ${id}::uuid`,
      '23514',
      'care_tickets_proof_check'
    )
    await rejectsWith(
      prisma.$executeRaw`UPDATE platform.care_tickets SET status = 'closed', close_kind = 'resolved', closed_at = now(), closed_by = 'off-1', resolution_proof_vi = 'ngắn' WHERE session_id = ${id}::uuid`,
      '23514',
      'resolution_proof_vi_check'
    )
    expect((await ticketsOf(id))[0].status).toBe('open')
  })

  it('a ticket closed as resolved keeps its close, and a set score never changes (guard)', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET resolution_proof_vi = 'đổi lại lời giải quyết' WHERE session_id = ${id}::uuid`, 'DX409', 'is closed')
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET closed_at = now() - interval '8 days' WHERE session_id = ${id}::uuid`, 'DX409', 'is closed')
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET status = 'open', closed_at = NULL, close_kind = NULL WHERE session_id = ${id}::uuid`, 'DX409', 'reopened')
    await prisma.$executeRaw`UPDATE platform.care_tickets SET csat_score = 4, csat_recorded_at = now() WHERE session_id = ${id}::uuid`
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET csat_score = 5 WHERE session_id = ${id}::uuid`, 'DX409', 'already has a score')
  })

  const closedTicket = async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em đang xử lý' })
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    return { htx, id }
  }

  it.each([
    ['owner, opened_at and first_response_at', "owner_user_id = 'someone', opened_at = now() - interval '1 day'"],
    ['first_response_at alone', "first_response_at = now() - interval '2 days'"],
    ['source_channel and source_id', "source_channel = 'zalo', source_id = 'changed-1'"],
    ['previous_ticket_id', 'previous_ticket_id = id'],
    ['reopen_count and reopen_reason_code', "reopen_count = 1, reopen_reason_code = 'other'"],
    ['paused_at and paused_business_minutes', "paused_at = now(), paused_business_minutes = 5"],
    ['data_status', "data_status = 'real'"],
  ])('a closed ticket refuses a change of %s (DX409)', async (_group, set) => {
    const { id } = await closedTicket()
    const before = (await ticketsOf(id))[0]
    await rejectsWith(prisma.$executeRawUnsafe(`UPDATE platform.care_tickets SET ${set} WHERE session_id = '${id}'::uuid`), 'DX409', 'is closed')
    expect((await ticketsOf(id))[0]).toEqual(before)
  })

  it('a closed ticket still takes the feedback marker and one score, and reopens from resolved only with a counted reason code', async () => {
    const { id } = await closedTicket()
    await prisma.$executeRaw`UPDATE platform.care_tickets SET feedback_asked_at = now(), updated_at = now() WHERE session_id = ${id}::uuid`
    await prisma.$executeRaw`UPDATE platform.care_tickets SET csat_score = 3, csat_recorded_at = now() WHERE session_id = ${id}::uuid`
    // The CHECK on the code is seen on an open ticket (on a closed one the guard answers first).
    const live = await newSession(newHtx())
    await writer.takeOver((await prisma.$queryRaw<{ htx_code: string }[]>`SELECT htx_code FROM platform.chat_sessions WHERE id = ${live}::uuid`)[0].htx_code, live, officer)
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET reopen_reason_code = 'bogus' WHERE session_id = ${live}::uuid`, '23514', 'reopen_reason_code_check')
    const reopen = (count: number, code: string | null) =>
      prisma.$executeRaw`UPDATE platform.care_tickets SET status = 'open', closed_at = NULL, close_kind = NULL, reopen_count = ${count}, reopen_reason_code = ${code} WHERE session_id = ${id}::uuid`
    await rejectsWith(reopen(0, 'not_resolved'), 'DX409', 'reopened')
    await rejectsWith(reopen(1, null), 'DX409', 'reopened')
    await reopen(1, 'not_resolved')
    expect((await ticketsOf(id))[0].status).toBe('open')
  })

  it('erasing a customer with the switch off still replaces the proof', async () => {
    const { id } = await closedTicket()
    const [customer] = await prisma.$queryRaw<{ external_user_id: string }[]>`SELECT external_user_id FROM platform.chat_sessions WHERE id = ${id}::uuid`
    expect((await ticketsOf(id))[0].resolution_proof_vi).toBe(PROOF)
    delete process.env.DXOS_CARE_TICKETS
    await sessions.eraseForUser('telegram', { externalUserId: customer.external_user_id })
    expect((await ticketsOf(id))[0].resolution_proof_vi).toBe(ticketSql.ERASED_PROOF_VI)
    // The table is not dropped here (the database is shared with the other suites); that the erasure survives its absence is proven at the
    // statement level in care-ticket-sql.test.ts: the statement that names the table is not sent when to_regclass says it is missing.
  })

  it('the row audit of a resolved ticket never holds the proof text, and the ticket row still does', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    const marker = 'ghi-chu-rieng-cua-can-bo-0912'
    await conversations.close(htx, id, officer, { resolutionProofVi: `Khách gọi lại, ${marker}, đã xử lý xong` })
    const [ticket] = await ticketsOf(id)
    expect(ticket.resolution_proof_vi).toContain(marker)
    const events = await prisma.$queryRaw<{ op: string; old_data: unknown; new_data: unknown }[]>`
      SELECT op, old_data, new_data FROM audit.events WHERE table_name = 'care_tickets' AND row_id = ${ticket.id as string}`
    expect(events.map((e) => e.op)).toEqual(expect.arrayContaining(['INSERT', 'UPDATE']))
    expect(JSON.stringify(events)).not.toContain(marker)
    expect(JSON.stringify(events)).toContain('<redacted>')
  })

  it('opt-out, stale close and erase close the ticket as source_closed', async () => {
    // opt-out
    let htx = newHtx()
    let id = await newSession(htx)
    await sessions.handOff(htx, id, 'off-1', 'needs_human')
    const [row] = await prisma.$queryRaw<{ external_user_id: string }[]>`SELECT external_user_id FROM platform.chat_sessions WHERE id = ${id}::uuid`
    expect(await sessions.optOutCustomer(htx, 'telegram', row.external_user_id)).toBe(1)
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'source_closed', closed_by: null })
    // stale close, in its own cooperative only
    htx = newHtx()
    id = await newSession(htx)
    await sessions.handOff(htx, id, 'off-1', 'needs_human')
    expect(await sessions.closeStaleHandedOff(`${htx}X`, new Date(Date.now() + 60_000))).toBe(0)
    expect((await ticketsOf(id))[0].status).toBe('open')
    expect(await sessions.closeStaleHandedOff(htx, new Date(Date.now() + 60_000))).toBe(1)
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'source_closed' })
    // The close route (care_session close without the ticket path) and the AI-side close agree.
    htx = newHtx()
    id = await newSession(htx)
    await sessions.handOff(htx, id, 'off-1', 'needs_human')
    expect(await sessions.closeCareSession(htx, id)).not.toBeNull()
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'source_closed' })
    // erase closes only `open` sessions; no normal flow leaves an open ticket on one, so the state is forced to show the call closes it.
    htx = newHtx()
    id = await newSession(htx)
    await sessions.handOff(htx, id, 'off-1', 'needs_human')
    await prisma.$executeRaw`UPDATE platform.chat_sessions SET status = 'open' WHERE id = ${id}::uuid`
    const [forced] = await prisma.$queryRaw<{ external_user_id: string }[]>`SELECT external_user_id FROM platform.chat_sessions WHERE id = ${id}::uuid`
    await sessions.eraseForUser('telegram', { externalUserId: forced.external_user_id })
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'source_closed' })
  })

  it('release closes the ticket as released', async () => {
    const htx = newHtx()
    const first = await newSession(htx)
    await writer.takeOver(htx, first, officer)
    expect(await writer.release(htx, first, officer)).toBe('ok')
    expect((await ticketsOf(first))[0]).toMatchObject({ status: 'closed', close_kind: 'released', closed_by: null, resolution_proof_vi: null })
    // The AI-side release (the internal route) does the same.
    const second = await newSession(htx)
    await sessions.handOff(htx, second, 'off-1', 'needs_human')
    expect(await sessions.release(htx, second)).not.toBeNull()
    expect((await ticketsOf(second))[0]).toMatchObject({ status: 'closed', close_kind: 'released' })
    // A new hand-off of the same chat is a new ticket; a released one is never the "previous resolved" ticket.
    await sessions.handOff(htx, second, 'off-1', 'needs_human')
    const rows = await ticketsOf(second)
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ status: 'open', previous_ticket_id: null })
  })

  it('the first staff reply sets first_response_at once', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    expect((await ticketsOf(id))[0].first_response_at).toBeNull()
    expect(await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Chào anh, em đang xử lý' })).toBe('sent')
    const first = (await ticketsOf(id))[0].first_response_at as Date
    expect(first).toBeInstanceOf(Date)
    expect(await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em đã gọi lại rồi ạ' })).toBe('sent')
    expect(((await ticketsOf(id))[0].first_response_at as Date).getTime()).toBe(first.getTime())
  })

  it('two approved proposals for one ticket give one open task', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    const [ticket] = await ticketsOf(id)
    expect(await tasks.createFromApproval(newTask(htx, id))).toBe('created')
    expect(await tasks.createFromApproval(newTask(htx, id))).toBe('duplicate_subject')
    const open = await prisma.$queryRaw<{ care_ticket_id: string }[]>`SELECT care_ticket_id::text AS care_ticket_id FROM platform.staff_tasks WHERE htx_code = ${htx} AND status <> 'done'`
    expect(open).toEqual([{ care_ticket_id: ticket.id }])
    // Once the task is done a later proposal may open another.
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', closed_reason = 'done', done_at = now() WHERE htx_code = ${htx}`
    expect(await tasks.createFromApproval(newTask(htx, id))).toBe('created')
  })

  it('a linked task waiting for acceptance blocks the close', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    expect(await tasks.createFromApproval(newTask(htx, id, { needsAcceptance: true }))).toBe('created')
    await expect(conversations.close(htx, id, officer, { resolutionProofVi: PROOF })).rejects.toMatchObject({ code: 'OPEN_ACCEPTANCE_TASK' })
    expect(await sessionStatus(id)).toBe('handed_off')
    expect((await ticketsOf(id))[0].status).toBe('open')
  })

  it('the detail reads the live ticket, else the newest, scoped by cooperative', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    expect(await conversations.ticketOf(htx, id)).toBeNull()
    await writer.takeOver(htx, id, officer)
    expect(await conversations.ticketOf(htx, id)).toMatchObject({ status: 'open', ownerUserId: 'off-1', closeKind: null, reopenCount: 0, previousTicketId: null, pausedAt: null })
    expect(await conversations.ticketOf(`${htx}X`, id)).toBeNull()
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    expect(await conversations.ticketOf(htx, id)).toMatchObject({ status: 'closed', closeKind: 'resolved', resolutionProofVi: PROOF })
  })

  it('a customer returning within 7 days gets a new ticket linked to the resolved one', async () => {
    const htx = newHtx()
    const channelUser = String(2_000_000_000 + ++n)
    const make = async () =>
      (
        await prisma.$queryRaw<{ id: string }[]>`
          INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, last_message_at)
          VALUES (${htx}, 'telegram', ${channelUser}, 'sales', 'open', now()) RETURNING id::text AS id`
      )[0].id
    const first = await make()
    await writer.takeOver(htx, first, officer)
    await conversations.close(htx, first, officer, { resolutionProofVi: PROOF })
    const second = await make()
    await writer.takeOver(htx, second, officer)
    const [firstTicket] = await ticketsOf(first)
    expect((await ticketsOf(second))[0].previous_ticket_id).toBe(firstTicket.id)
  })

  it('a resolved ticket closed 8 days ago is not linked as the previous one', async () => {
    const htx = newHtx()
    const channelUser = String(3_000_000_000 + ++n)
    // A closed ticket cannot be edited (guard), so the old one is inserted as it would have been written 8 days ago.
    const old = (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, last_message_at)
        VALUES (${htx}, 'telegram', ${channelUser}, 'sales', 'closed', now() - interval '8 days') RETURNING id::text AS id`
    )[0].id
    await prisma.$executeRaw`
      INSERT INTO platform.care_tickets (htx_code, session_id, source_channel, source_id, status, owner_user_id, opened_at, closed_at, closed_by, close_kind, resolution_proof_vi)
      VALUES (${htx}, ${old}::uuid, 'telegram', 'old-1', 'closed', 'off-1', now() - interval '9 days', now() - interval '8 days', 'off-1', 'resolved', ${PROOF})`
    const fresh = (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, last_message_at)
        VALUES (${htx}, 'telegram', ${channelUser}, 'sales', 'open', now()) RETURNING id::text AS id`
    )[0].id
    await writer.takeOver(htx, fresh, officer)
    expect((await ticketsOf(fresh))[0]).toMatchObject({ status: 'open', previous_ticket_id: null })
  })

  it('erasing a customer replaces the proof of their tickets by the placeholder; the guard allows only that change', async () => {
    const htx = newHtx()
    const id = await newSession(htx)
    await writer.takeOver(htx, id, officer)
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    const other = await newSession(htx)
    await writer.takeOver(htx, other, officer)
    await conversations.close(htx, other, officer, { resolutionProofVi: PROOF })
    const [customer] = await prisma.$queryRaw<{ external_user_id: string }[]>`SELECT external_user_id FROM platform.chat_sessions WHERE id = ${id}::uuid`
    const erased = ticketSql.ERASED_PROOF_VI
    // Any other change of a closed ticket's proof is still refused.
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET resolution_proof_vi = 'một nội dung khác hẳn' WHERE session_id = ${id}::uuid`, 'DX409', 'is closed')
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET resolution_proof_vi = NULL WHERE session_id = ${id}::uuid`, 'DX409')
    await sessions.eraseForUser('telegram', { externalUserId: customer.external_user_id })
    expect((await ticketsOf(id))[0]).toMatchObject({ status: 'closed', close_kind: 'resolved', closed_by: 'off-1', resolution_proof_vi: erased })
    // Another customer's ticket keeps its proof.
    expect((await ticketsOf(other))[0].resolution_proof_vi).toBe(PROOF)
    // Closing data stays as it was: the guard still refuses everything but the placeholder.
    await rejectsWith(prisma.$executeRaw`UPDATE platform.care_tickets SET closed_by = 'someone' WHERE session_id = ${id}::uuid`, 'DX409', 'is closed')
    // Erasing again changes nothing and does not raise.
    await sessions.eraseForUser('telegram', { externalUserId: customer.external_user_id })
    expect((await ticketsOf(id))[0].resolution_proof_vi).toBe(erased)
  })

  it('the switch off writes no ticket row and close behaves as before', async () => {
    delete process.env.DXOS_CARE_TICKETS
    const htx = newHtx()
    const a = await newSession(htx)
    await sessions.handOff(htx, a, null, 'needs_human')
    await writer.takeOver(htx, a, officer)
    expect(await writer.sendStaff({ htxCode: htx, sessionId: a, staffId: 'off-1', text: 'Chào anh' })).toBe('sent')
    expect(await tasks.createFromApproval(newTask(htx, a))).toBe('created')
    expect(await tasks.createFromApproval(newTask(htx, a))).toBe('created') // no ticket, so no one-open-task-per-ticket limit
    // Close without any proof: as before.
    await conversations.close(htx, a, officer)
    expect(await sessionStatus(a)).toBe('closed')
    // Release, stale close, opt-out.
    const b = await newSession(htx)
    await writer.takeOver(htx, b, officer)
    expect(await writer.release(htx, b, officer)).toBe('ok')
    const c = await newSession(htx)
    await sessions.handOff(htx, c, 'off-1', 'needs_human')
    expect(await sessions.closeStaleHandedOff(htx, new Date(Date.now() + 60_000))).toBe(1)
    expect(await countAll(htx)).toBe(0)
    const linked = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.staff_tasks WHERE htx_code = ${htx} AND care_ticket_id IS NOT NULL`
    expect(linked[0].n).toBe(0)
    expect(await conversations.ticketOf(htx, a)).toBeNull() // the reader itself knows nothing about the switch: the route does
  })

  // WP05-04: the staff-task view reads the conversation of the task's ticket through a subselect that is part of every SELECT and RETURNING.
  it('a task made from a ticket reads the ticket conversation in find, list and a transition; never another cooperative\'s; null with the switch off', async () => {
    const htx = newHtx()
    const other = newHtx()
    const mine = await newSession(htx)
    const theirs = await newSession(other)
    await writer.takeOver(htx, mine, officer)
    await writer.takeOver(other, theirs, officer)
    const [ticket] = await ticketsOf(mine)
    const [otherTicket] = await ticketsOf(theirs)
    // The way the A8 action writes it: the ticket is the source and there is no source session of its own.
    expect(await tasks.createFromApproval(newTask(htx, mine, { sourceSessionId: null, sourceTicketId: ticket.id }))).toBe('created')
    expect(await tasks.createFromApproval(newTask(other, theirs, { sourceSessionId: null, sourceTicketId: otherTicket.id }))).toBe('created')
    const idOf = async (h: string) => (await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.staff_tasks WHERE htx_code = ${h}`)[0].id
    const taskId = await idOf(htx)
    const otherTaskId = await idOf(other)

    expect(await tasks.find(htx, taskId)).toMatchObject({ sourceSessionId: null, ticketSessionId: mine })
    expect((await tasks.list(htx, { statuses: ['open'] })).map((t) => [t.id, t.ticketSessionId])).toEqual([[taskId, mine]])
    expect(await tasks.find(other, otherTaskId)).toMatchObject({ ticketSessionId: theirs })
    // the UPDATE ... RETURNING form
    expect(await tasks.transition(htx, taskId, 'in_progress', 'user:off-1', 'off-1')).toMatchObject({ status: 'in_progress', ticketSessionId: mine })
    expect(await tasks.reassign(htx, taskId, { kind: 'user', ref: 'off-2', name: 'Cán bộ hai' }, 'user:mgr-1')).toMatchObject({ assigneeRef: 'off-2', ticketSessionId: mine })

    // A task wrongly pointing at another cooperative's ticket never shows that cooperative's conversation.
    // (the other task is closed first: one open task per ticket)
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', closed_reason = 'done', done_at = now() WHERE id = ${otherTaskId}::uuid`
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET care_ticket_id = ${otherTicket.id}::uuid WHERE id = ${taskId}::uuid`
    expect(await tasks.find(htx, taskId)).toMatchObject({ ticketSessionId: null })
    expect(JSON.stringify(await tasks.list(htx, { statuses: ['open', 'in_progress', 'done'] }))).not.toContain(theirs)
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET care_ticket_id = ${ticket.id}::uuid WHERE id = ${taskId}::uuid`

    // Switch off: the same rows, the queries still run, and the ticket is not read.
    delete process.env.DXOS_CARE_TICKETS
    try {
      expect(await tasks.find(htx, taskId)).toMatchObject({ ticketSessionId: null })
      expect((await tasks.list(htx, { statuses: ['in_progress'] })).map((t) => t.ticketSessionId)).toEqual([null])
      expect(await tasks.transition(htx, taskId, 'done', 'user:off-2', 'off-2')).toMatchObject({ status: 'done', ticketSessionId: null })
    } finally {
      process.env.DXOS_CARE_TICKETS = '1'
    }
  })
})

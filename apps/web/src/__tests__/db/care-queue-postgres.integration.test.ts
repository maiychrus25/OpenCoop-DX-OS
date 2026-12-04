/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The care queue read (WP09-03) and the U07 flow on a real Postgres. Runs only when CARE_QUEUE_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   CARE_QUEUE_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/care-queue-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code, so rows of other tests do not matter.

export {}

const url = process.env.CARE_QUEUE_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('CARE_QUEUE_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

// Only the caller comes from here; every other module is the real one.
const mockCaller = { role: 'manager', htx: 'NONE' }
jest.mock('@/lib/api/tenant', () => ({
  requireTenant: async () => ({ userId: 'mgr-1', role: mockCaller.role, htxCode: mockCaller.htx, htxProfileId: 'p' }),
}))
// The owner names come from Keycloak, which this suite does not have: the directory answers "unavailable", so ownerName is null.
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({
  KeycloakAdminAdapter: class {
    listUsersByRole(): Promise<never> {
      return Promise.reject(new Error('no directory in this suite'))
    }
  },
}))

maybe('the care queue read and the U07 flow on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let writer: import('@/infrastructure/db/care/PostgresCareReplyWriter').PostgresCareReplyWriter
  let conversations: import('@/application/care/ConversationService').ConversationService
  let ops: import('@/infrastructure/db/care/PostgresCareTicketOps').PostgresCareTicketOps
  let sessionRepo: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let sessionService: import('@/application/agent/session/ChatSessionService').ChatSessionService
  let tasks: import('@/infrastructure/db/agent/PostgresStaffTaskRepository').PostgresStaffTaskRepository
  let ticketSql: typeof import('@/infrastructure/db/care/care-ticket-sql')
  let sla: typeof import('@/domain/care/care-sla')

  const PREFIX = `CQ${String(Date.now()).slice(-5)}`
  let n = 0
  const newHtx = () => `${PREFIX}${++n}`
  const officer = { id: 'off-1', role: 'officer' as const }
  const PROOF = 'Đã gọi lại khách và xử lý xong'
  const as = (htx: string, role = 'manager') => {
    mockCaller.htx = htx
    mockCaller.role = role
  }

  // A session with no reason (a handed_off session a person never took over); the plain INSERT is the neighbouring suites' way.
  const newSession = async (htx: string, status = 'open', channel = 'telegram') =>
    (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, last_message_at)
        VALUES (${htx}, ${channel}, ${String(3_000_000_000 + ++n)}, 'sales', ${status}, ${status === 'handed_off' ? new Date() : null}, now() - interval '3 days') RETURNING id::text AS id`
    )[0].id
  const handedOff = async (htx: string, reason: 'complaint' | 'health' | 'needs_human', assignee: string | null = 'off-1') => {
    const id = await newSession(htx)
    expect(await sessionRepo.handOff(htx, id, assignee, reason)).not.toBeNull()
    return id
  }
  const noReasonTicket = async (htx: string) => {
    const id = await newSession(htx, 'handed_off')
    await prisma.$transaction((tx) => ticketSql.openLiveTicket(tx, htx, id, null))
    return id
  }
  const ticketIdOf = async (sessionId: string) => (await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.care_tickets WHERE session_id = ${sessionId}::uuid ORDER BY opened_at DESC LIMIT 1`)[0].id
  const listOf = async (htx: string, filter: Partial<Parameters<typeof ops.list>[1]> = {}) => ops.list(htx, { status: 'open', cursor: 0, ...filter })
  const callList = async (query = '') => {
    const { GET } = require('@/app/api/care/tickets/route')
    return GET(new Request(`http://web/x${query}`), { params: Promise.resolve({}) })
  }
  const asks = (htx: string) => prisma.$queryRaw<{ text: string }[]>`SELECT text FROM platform.telegram_outbox WHERE htx_code = ${htx} AND text LIKE '%hài lòng ở mức nào%'`
  const externalIdOf = async (sessionId: string) => (await prisma.$queryRaw<{ e: string }[]>`SELECT external_user_id AS e FROM platform.chat_sessions WHERE id = ${sessionId}::uuid`)[0].e
  const vnDay = (offsetDays: number) => new Date(Date.now() + 7 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10)
  const newTask = (htx: string, sessionId: string) => ({
    htxCode: htx, proposalId: require('crypto').randomUUID() as string, titleVi: 'Gọi lại khách', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user' as const, assigneeRef: 'off-1',
    assigneeName: 'Cán bộ', sourceKind: 'care.handoff', sourceSessionId: sessionId, sourceProposalId: null,
  })

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresChatSessionRepository } = require('@/infrastructure/db/agent/PostgresChatSessionRepository')
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const { PostgresCareReplyWriter } = require('@/infrastructure/db/care/PostgresCareReplyWriter')
    const { PostgresCareTicketReader } = require('@/infrastructure/db/care/PostgresCareTicketReader')
    const { PostgresCareTicketOps } = require('@/infrastructure/db/care/PostgresCareTicketOps')
    const { ConversationService } = require('@/application/care/ConversationService')
    const { ChatSessionService } = require('@/application/agent/session/ChatSessionService')
    ticketSql = require('@/infrastructure/db/care/care-ticket-sql')
    sla = require('@/domain/care/care-sla')
    writer = new PostgresCareReplyWriter()
    sessionRepo = new PostgresChatSessionRepository()
    sessionService = new ChatSessionService(sessionRepo)
    tasks = new PostgresStaffTaskRepository()
    ops = new PostgresCareTicketOps()
    conversations = new ConversationService({ sessions: sessionService, staffReplies: writer, actions: writer, tickets: new PostgresCareTicketReader() })
  })
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
    delete process.env.DXOS_DEMO_REALM
    as('NONE')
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

  it('U07 end to end: the customer writes, a person takes the ticket, a task is done, the ticket closes, the score is asked and answered', async () => {
    const htx = newHtx()
    const customer = '4100000001'
    const first = await sessionService.recordUserTurnAndBuildContext({ htxCode: htx, channel: 'telegram', externalUserId: customer, workflowKind: 'sales', text: 'Chè giao thiếu một gói' })
    const id = first.sessionId
    expect(await sessionRepo.handOff(htx, id, 'off-1', 'complaint')).not.toBeNull()
    const ticketId = await ticketIdOf(id)

    let [row] = (await listOf(htx)).items
    expect(row).toMatchObject({ id: ticketId, topic: 'complaint', channel: 'telegram', ownerUserId: 'off-1', csat: { askedAt: null, score: null }, sessionId: id })
    expect(row.customerLabel).toBe(`Khách #${id.replace(/-/g, '').slice(0, 4)}`)
    expect(JSON.stringify(row)).not.toContain(customer)
    expect(row.sla.response.state).toBe('on_track')

    expect(await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em xin lỗi, em gửi bù ngay' })).toBe('sent')
    ;[row] = (await listOf(htx)).items
    // The response clock is met while the resolution clock still runs: two separate clocks.
    expect(row.sla.response.state).toBe('met')
    expect(row.sla.resolution.state).toBe('on_track')

    expect(await tasks.createFromApproval(newTask(htx, id))).toBe('created')
    const taskId = (await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.staff_tasks WHERE htx_code = ${htx}`)[0].id
    expect(await tasks.transition(htx, taskId, 'in_progress', 'off-1')).not.toBeNull()
    expect(await tasks.transition(htx, taskId, 'done', 'off-1')).not.toBeNull()

    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    expect((await listOf(htx)).items).toEqual([])
    ;[row] = (await listOf(htx, { status: 'closed' })).items
    expect(row).toMatchObject({ id: ticketId, closeKind: 'resolved', topic: 'complaint' })
    expect(row.csat.askedAt).not.toBeNull()
    expect(row.csat.score).toBeNull()
    expect(await asks(htx)).toHaveLength(1)

    // The customer does not answer: no score in the list, and not in the average.
    const window = { from: vnDay(-1), to: vnDay(2) }
    expect((await ops.stats(htx, window.from, window.to)).csat).toMatchObject({ asked: 1, responded: 0, average: null })

    expect(await ops.recordCsat('telegram', customer, 5)).toBe(htx)
    ;[row] = (await listOf(htx, { status: 'closed' })).items
    expect(row.csat.score).toBe(5)
    expect((await ops.stats(htx, window.from, window.to)).csat).toMatchObject({ asked: 1, responded: 1, average: 5 })
  })

  it('the topic filter and the summary never cross two cooperatives', async () => {
    const a = newHtx()
    const b = newHtx()
    await handedOff(a, 'complaint')
    await handedOff(a, 'complaint')
    await handedOff(a, 'health')
    await noReasonTicket(a)
    await handedOff(b, 'complaint')
    await handedOff(b, 'needs_human')

    expect((await listOf(a, { topic: 'complaint' })).items).toHaveLength(2)
    expect((await listOf(b, { topic: 'complaint' })).items).toHaveLength(1)
    expect((await listOf(b, { topic: 'health' })).items).toEqual([])
    expect((await listOf(a)).items).toHaveLength(4)

    const sa = await ops.summary(a)
    expect(sa).toMatchObject({ open: 4, partial: false, byTopic: { complaint: 2, health: 1, none: 1, needs_human: 0 } })
    const sb = await ops.summary(b)
    expect(sb).toMatchObject({ open: 2, byTopic: { complaint: 1, needs_human: 1, none: 0, health: 0 } })
    expect(await ops.summary(newHtx())).toMatchObject({ open: 0, dataStatus: 'insufficient_evidence' })
    expect(sa.byTopic.complaint + sb.byTopic.complaint).toBe(3)

    // Through the routes the cooperative is the caller's own, and the role is checked first.
    as(a)
    const body = await (await callList('?topic=complaint')).json()
    expect(body.data.items).toHaveLength(2)
    expect(body.data.items.every((i: { ownerName: string | null }) => i.ownerName === null)).toBe(true) // no directory here: null, not an error
    const { GET: summary } = require('@/app/api/care/tickets/summary/route')
    expect((await (await summary(new Request('http://web/x'), { params: Promise.resolve({}) })).json()).data.byTopic.complaint).toBe(2)
    as(a, 'farmer')
    expect((await callList('?topic=nonsense')).status).toBe(403)
    expect((await summary(new Request('http://web/x'), { params: Promise.resolve({}) })).status).toBe(403)
    as(a)
    expect((await callList('?topic=nonsense')).status).toBe(400)
  })

  it('topic=none lists only the tickets whose session has no reason; owner=me lists only the caller\'s', async () => {
    const htx = newHtx()
    const none = await noReasonTicket(htx)
    await handedOff(htx, 'health', 'mgr-1')
    await handedOff(htx, 'health', 'off-1')
    expect((await listOf(htx, { topic: 'none' })).items.map((i) => i.sessionId)).toEqual([none])
    expect((await listOf(htx, { topic: 'none' })).items[0].topic).toBeNull()
    const mine = await listOf(htx, { ownerUserId: 'mgr-1' })
    expect(mine.items).toHaveLength(1)
    expect(mine.items[0].ownerUserId).toBe('mgr-1')
    as(htx)
    expect((await (await callList('?owner=me')).json()).data.items).toHaveLength(1) // the caller of this suite is mgr-1
  })

  it('the join does not duplicate a ticket, and a reopened ticket is one row', async () => {
    const htx = newHtx()
    const id = await handedOff(htx, 'complaint')
    await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em đang xử lý' })
    await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    await ops.reopen(htx, await ticketIdOf(id), officer, 'not_resolved')
    const out = await listOf(htx)
    expect(out.items).toHaveLength(1)
    expect((await listOf(htx, { status: 'closed' })).items).toEqual([])
    expect((await ops.summary(htx)).open).toBe(1)
    // Several tickets of one cooperative on several sessions: one row each.
    for (let i = 0; i < 3; i++) await handedOff(htx, 'health')
    expect((await listOf(htx)).items).toHaveLength(4)
    expect(new Set((await listOf(htx)).items.map((i) => i.id)).size).toBe(4)
  })

  it('a pause moves the resolution clock only: the response clock keeps running, the resolution clock stops at the pause', async () => {
    const htx = newHtx()
    const id = await handedOff(htx, 'complaint')
    const ticketId = await ticketIdOf(id)
    await prisma.$executeRaw`UPDATE platform.care_tickets SET opened_at = now() - interval '3 days' WHERE id = ${ticketId}::uuid`
    await ops.pause(htx, ticketId, officer, 'waiting_customer')
    const pausedAt = (await prisma.$queryRaw<{ p: Date; o: Date }[]>`SELECT paused_at AS p, opened_at AS o FROM platform.care_tickets WHERE id = ${ticketId}::uuid`)[0]
    const [paused] = (await listOf(htx)).items
    expect(paused.sla.resolution.state).toBe('paused')
    expect(paused.sla.resolution.elapsedMinutes).toBe(sla.businessMinutesBetween(pausedAt.o, pausedAt.p))
    // Nobody answered for three days: the response clock does not pause.
    expect(paused.sla.response.state).toBe('breached')
    expect(paused.sla.response.elapsedMinutes).toBeGreaterThanOrEqual(paused.sla.resolution.elapsedMinutes)

    // Resume after a pause of two days: the paused working minutes are taken off the resolution clock only.
    await prisma.$executeRaw`UPDATE platform.care_tickets SET paused_at = now() - interval '2 days' WHERE id = ${ticketId}::uuid`
    await ops.resume(htx, ticketId, officer)
    const stored = (await prisma.$queryRaw<{ m: number }[]>`SELECT paused_business_minutes AS m FROM platform.care_tickets WHERE id = ${ticketId}::uuid`)[0].m
    expect(stored).toBeGreaterThan(0)
    const [resumed] = (await listOf(htx)).items
    expect(resumed.sla.resolution.state).not.toBe('paused')
    expect(resumed.sla.resolution.elapsedMinutes).toBeLessThan(resumed.sla.response.elapsedMinutes)
    expect(resumed.sla.response.elapsedMinutes - resumed.sla.resolution.elapsedMinutes).toBeGreaterThanOrEqual(stored - 1)
  })

  it('a closed ticket with no score has score null and stays out of the average; a score of 5 then appears', async () => {
    const htx = newHtx()
    const a = await handedOff(htx, 'complaint')
    const b = await handedOff(htx, 'health')
    for (const id of [a, b]) {
      await writer.sendStaff({ htxCode: htx, sessionId: id, staffId: 'off-1', text: 'Em đang xử lý' })
      await conversations.close(htx, id, officer, { resolutionProofVi: PROOF })
    }
    const window = { from: vnDay(-1), to: vnDay(2) }
    let closed = (await listOf(htx, { status: 'closed' })).items
    expect(closed).toHaveLength(2)
    for (const t of closed) expect(t.csat).toEqual({ askedAt: expect.any(String), score: null })
    expect((await ops.stats(htx, window.from, window.to)).csat).toMatchObject({ asked: 2, responded: 0, average: null })

    expect(await ops.recordCsat('telegram', await externalIdOf(a), 5)).toBe(htx)
    closed = (await listOf(htx, { status: 'closed' })).items
    expect(closed.find((t) => t.sessionId === a)?.csat.score).toBe(5)
    expect(closed.find((t) => t.sessionId === b)?.csat.score).toBeNull()
    expect((await ops.stats(htx, window.from, window.to)).csat).toMatchObject({ asked: 2, responded: 1, average: 5 })
  })

  it('dataStatus follows the rule of the Action Hub: the row, insufficient_evidence for none, synthetic on a demo installation', async () => {
    const htx = newHtx()
    const real = await handedOff(htx, 'complaint')
    const unset = await handedOff(htx, 'health')
    await prisma.$executeRaw`UPDATE platform.care_tickets SET data_status = 'real' WHERE session_id = ${real}::uuid`
    as(htx)
    const statuses = async () => Object.fromEntries((await (await callList()).json()).data.items.map((i: { sessionId: string; dataStatus: string }) => [i.sessionId, i.dataStatus]))
    expect(await statuses()).toEqual({ [real]: 'real', [unset]: 'insufficient_evidence' })
    process.env.DXOS_DEMO_REALM = '1'
    expect(await statuses()).toEqual({ [real]: 'synthetic', [unset]: 'synthetic' })
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { CSAT_ASK_TEXT, resolveLiveTicket, resumeOnCustomerMessage } from '@/infrastructure/db/care/care-ticket-sql'
import { PostgresCareTicketOps, SLA_SCAN_LIMIT } from '@/infrastructure/db/care/PostgresCareTicketOps'

const executeRaw = jest.fn()
const queryRaw = jest.fn()
const emitEvent = jest.fn()
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: (...a: unknown[]) => emitEvent(...a) }))
const tx = { $executeRaw: (...a: unknown[]) => executeRaw(...a), $queryRaw: (...a: unknown[]) => queryRaw(...a) }
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a), $transaction: (fn: (t: unknown) => unknown) => fn(tx) },
}))
const sql = (call: unknown[]) => ((call[0] as { strings?: string[] }).strings ?? (call[0] as string[])).join('?').replace(/\s+/g, ' ')

const flat = (call: unknown[]) => Prisma.sql(call[0] as TemplateStringsArray, ...call.slice(1)).sql.replace(/\s+/g, ' ')
const ago = (h: number) => new Date(Date.now() - h * 3_600_000)
const row = (over: Record<string, unknown> = {}) => ({
  id: 't1', session_id: 's1', status: 'open', owner_user_id: 'u1', opened_at: ago(1), first_response_at: null, close_kind: null, closed_at: null,
  resolution_proof_vi: null, reopen_count: 0, previous_ticket_id: null, paused_at: null, paused_business_minutes: 0, db_now: new Date(), ...over,
})
const actor = { id: 'u1', role: 'manager' as const }
const officerU1 = { id: 'u1', role: 'officer' as const }

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
  process.env.DXOS_CARE_TICKETS = '1'
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe('pause, resume, reopen', () => {
  it('a missing or unknown reason code is 422 before any statement', async () => {
    const ops = new PostgresCareTicketOps()
    for (const code of [undefined, '', 'free text', 42]) await expect(ops.pause('TC', 't1', actor, code)).rejects.toMatchObject({ code: 'REASON_CODE_REQUIRED' })
    await expect(ops.reopen('TC', 't1', actor, 'waiting_customer')).rejects.toMatchObject({ code: 'REASON_CODE_REQUIRED' })
    expect(queryRaw).not.toHaveBeenCalled()
    expect(executeRaw).not.toHaveBeenCalled()
  })

  it('a ticket of another cooperative is not found', async () => {
    queryRaw.mockResolvedValueOnce([])
    await expect(new PostgresCareTicketOps().pause('OTHER', 't1', actor, 'other')).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(sql(queryRaw.mock.calls[0])).toContain('htx_code =')
  })

  it('pause writes paused_at, the event and the audit with the code and no text', async () => {
    queryRaw.mockResolvedValueOnce([row()])
    await new PostgresCareTicketOps().pause('TC', 't1', actor, 'waiting_customer')
    expect(executeRaw.mock.calls.some((c) => sql(c).includes('SET paused_at = now()'))).toBe(true)
    expect(emitEvent).toHaveBeenCalledWith(tx, expect.objectContaining({ topic: 'care.ticket.paused', payload: { ticket_id: 't1', reason_code: 'waiting_customer' } }))
    expect(executeRaw.mock.calls.some((c) => sql(c).includes('audit.record_event'))).toBe(true)
  })

  it('pausing twice, resuming a running ticket and pausing a closed one are TICKET_TRANSITION', async () => {
    const ops = new PostgresCareTicketOps()
    queryRaw.mockResolvedValueOnce([row({ paused_at: ago(2) })])
    await expect(ops.pause('TC', 't1', actor, 'other')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' })
    queryRaw.mockResolvedValueOnce([row()])
    await expect(ops.resume('TC', 't1', actor)).rejects.toMatchObject({ code: 'TICKET_TRANSITION' })
    queryRaw.mockResolvedValueOnce([row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1) })])
    await expect(ops.pause('TC', 't1', actor, 'other')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' })
  })

  it('reopen is allowed from resolved only, and not when the session has another live ticket', async () => {
    const ops = new PostgresCareTicketOps()
    queryRaw.mockResolvedValueOnce([row({ status: 'closed', close_kind: 'released', closed_at: ago(1) })])
    await expect(ops.reopen('TC', 't1', actor, 'not_resolved')).rejects.toMatchObject({ code: 'TICKET_TRANSITION' })
    queryRaw.mockResolvedValueOnce([row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1) })]).mockResolvedValueOnce([{ ok: true }])
    await expect(ops.reopen('TC', 't1', actor, 'not_resolved')).rejects.toMatchObject({ code: 'TICKET_ALREADY_OPEN' })
    expect(executeRaw.mock.calls.some((c) => sql(c).includes("SET status = 'open'"))).toBe(false)
  })

  it('reopen keeps the owner and clears the proof, in one statement scoped by cooperative', async () => {
    queryRaw.mockResolvedValueOnce([row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1), reopen_count: 1 })]).mockResolvedValueOnce([{ ok: false }])
    await new PostgresCareTicketOps().reopen('TC', 't1', actor, 'customer_returned')
    const update = sql(executeRaw.mock.calls.find((c) => sql(c).includes("SET status = 'open'"))!)
    expect(update).toContain('resolution_proof_vi = NULL')
    expect(update).toContain('htx_code =')
    expect(update).not.toContain('owner_user_id')
    expect(emitEvent).toHaveBeenCalledWith(tx, expect.objectContaining({ topic: 'care.ticket.reopened', payload: { ticket_id: 't1', reason_code: 'customer_returned', reopen_count: 2 } }))
  })
})

describe('who may act', () => {
  const closedRow = row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1), owner_user_id: 'u1' })
  it('an officer who is not the owner gets the close route answer (409 care_session_not_yours) and nothing is written', async () => {
    const ops = new PostgresCareTicketOps()
    for (const run of [() => ops.pause('TC', 't1', { id: 'u2', role: 'officer' }, 'other'), () => ops.resume('TC', 't1', { id: 'u2', role: 'officer' }), () => ops.reopen('TC', 't1', { id: 'u2', role: 'officer' }, 'other')]) {
      queryRaw.mockResolvedValueOnce([closedRow])
      await expect(run()).rejects.toMatchObject({ code: 'care_session_not_yours' })
    }
    expect(executeRaw.mock.calls.filter((c) => !sql(c).includes('set_config'))).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('an officer acts on their own ticket and a manager on any ticket of the cooperative', async () => {
    const ops = new PostgresCareTicketOps()
    queryRaw.mockResolvedValueOnce([row({ owner_user_id: 'u1' })])
    await ops.pause('TC', 't1', officerU1, 'other')
    queryRaw.mockResolvedValueOnce([row({ owner_user_id: 'someone-else' })])
    await ops.pause('TC', 't1', { id: 'mgr', role: 'manager' }, 'other')
    expect(emitEvent).toHaveBeenCalledTimes(2)
  })

  it('an unowned ticket is not an officer one; the statement is scoped by cooperative and locks the row', async () => {
    queryRaw.mockResolvedValueOnce([row({ owner_user_id: null })])
    await expect(new PostgresCareTicketOps().pause('TC', 't1', officerU1, 'other')).rejects.toMatchObject({ code: 'care_session_not_yours' })
    expect(sql(queryRaw.mock.calls[0])).toMatch(/htx_code = \?.*FOR UPDATE/)
  })
})

describe('resume and reopen details', () => {
  it('resume counts the pause up to the database clock, not the application clock', async () => {
    // Paused Saturday 12:00 Vietnam; the database says it is Saturday 13:00: 60 minutes whatever this machine thinks.
    queryRaw.mockResolvedValueOnce([row({ paused_at: new Date('2026-12-05T12:00:00+07:00'), db_now: new Date('2026-12-05T13:00:00+07:00') })])
    await new PostgresCareTicketOps().resume('TC', 't1', actor)
    const update = executeRaw.mock.calls.find((c) => sql(c).includes('paused_business_minutes = paused_business_minutes +'))!
    expect(update).toContain(60)
  })

  it('two reopens racing: the unique violation is 409 TICKET_ALREADY_OPEN, any other error stays', async () => {
    const ops = new PostgresCareTicketOps()
    const closed = row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1) })
    queryRaw.mockResolvedValueOnce([closed]).mockResolvedValueOnce([{ ok: false }])
    executeRaw.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('Code: `23505`. unique constraint "care_tickets_one_live_per_session"'))
    await expect(ops.reopen('TC', 't1', actor, 'other')).rejects.toMatchObject({ code: 'TICKET_ALREADY_OPEN' })
    queryRaw.mockResolvedValueOnce([closed]).mockResolvedValueOnce([{ ok: false }])
    executeRaw.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('connection lost'))
    await expect(ops.reopen('TC', 't1', actor, 'other')).rejects.toThrow('connection lost')
  })
})

describe('list', () => {
  it('without sla scans one page and gives a cursor when there is more', async () => {
    queryRaw.mockResolvedValueOnce(Array.from({ length: 51 }, (_, i) => row({ id: `t${i}` })))
    const out = await new PostgresCareTicketOps().list('TC', { status: 'open', cursor: 0 })
    expect(out.items).toHaveLength(50)
    expect(out.nextCursor).toBe('50')
  })

  it('carries the ticket\'s own data_status, null when the column says none or something unknown', async () => {
    queryRaw.mockResolvedValueOnce([row({ id: 'a', data_status: 'synthetic' }), row({ id: 'b', data_status: null }), row({ id: 'c', data_status: 'odd' })])
    const out = await new PostgresCareTicketOps().list('TC', { status: 'open', cursor: 0 })
    expect(out.items.map((i) => [i.id, i.dataStatus])).toEqual([['a', 'synthetic'], ['b', null], ['c', null]])
    expect(sql(queryRaw.mock.calls[0])).toContain('data_status')
  })

  it('with sla keeps only the matching tickets and scans at most the bound', async () => {
    const late = row({ id: 'late', opened_at: ago(24 * 20) })
    const fresh = row({ id: 'fresh', opened_at: new Date() })
    queryRaw.mockResolvedValueOnce([fresh, late])
    const out = await new PostgresCareTicketOps().list('TC', { status: 'open', sla: 'breached', cursor: 0 })
    expect(out.items.map((i) => i.id)).toEqual(['late'])
    expect(out.nextCursor).toBeNull()
    expect(sql(queryRaw.mock.calls[0])).toContain('LIMIT ?')
    expect((queryRaw.mock.calls[0] as unknown[]).includes(SLA_SCAN_LIMIT)).toBe(true)
  })

  it('a full scan that still had room gives the next position', async () => {
    queryRaw.mockResolvedValueOnce(Array.from({ length: SLA_SCAN_LIMIT }, (_, i) => row({ id: `t${i}`, opened_at: new Date() })))
    const out = await new PostgresCareTicketOps().list('TC', { status: 'open', sla: 'breached', cursor: 500 })
    expect(out.items).toEqual([])
    expect(out.nextCursor).toBe('1000')
  })
})

describe('list: queue fields and filters', () => {
  const ops = new PostgresCareTicketOps()
  const SID = 'ab12cdef-0000-4000-8000-000000000001'

  it('carries topic, channel, the conversations label and the score; a missing score is null, never 0', async () => {
    queryRaw.mockResolvedValueOnce([
      row({ id: 'a', session_id: SID, handoff_reason: 'complaint', channel: 'zalo', feedback_asked_at: ago(1), csat_score: null }),
      row({ id: 'b', handoff_reason: null, channel: 'telegram', feedback_asked_at: null, csat_score: 5 }),
      row({ id: 'c', handoff_reason: 'odd', channel: 'web' }),
    ])
    const out = await ops.list('TC', { status: 'open', cursor: 0 })
    expect(out.items[0]).toMatchObject({ topic: 'complaint', channel: 'zalo', customerLabel: 'Khách #ab12', csat: { askedAt: expect.any(String), score: null } })
    expect(out.items[1]).toMatchObject({ topic: null, csat: { askedAt: null, score: 5 } })
    expect(out.items[2]).toMatchObject({ topic: null, csat: { askedAt: null, score: null } })
    expect(JSON.stringify(out.items)).not.toContain('external')
  })

  it('joins the session on its id and the cooperative; the topic and owner filters sit in the WHERE, before the limit', async () => {
    queryRaw.mockResolvedValue([])
    await ops.list('TC', { status: 'open', topic: 'health', ownerUserId: 'u9', cursor: 0 })
    const text = flat(queryRaw.mock.calls[0])
    expect(text).toContain('JOIN platform.chat_sessions s ON s.id = t.session_id AND s.htx_code = t.htx_code')
    expect(text.indexOf('s.handoff_reason = ?')).toBeGreaterThan(0)
    expect(text.indexOf('s.handoff_reason = ?')).toBeLessThan(text.indexOf('LIMIT'))
    expect(text.indexOf('t.owner_user_id = ?')).toBeLessThan(text.indexOf('LIMIT'))
    expect(Prisma.sql(queryRaw.mock.calls[0][0], ...queryRaw.mock.calls[0].slice(1)).values).toEqual(expect.arrayContaining(['health', 'u9']))
    queryRaw.mockClear()
    await ops.list('TC', { status: 'open', topic: 'none', cursor: 0 })
    expect(flat(queryRaw.mock.calls[0])).toContain('s.handoff_reason IS NULL')
  })
})

describe('summary', () => {
  const ops = new PostgresCareTicketOps()
  const group = (topic: string | null, n: number, over: Record<string, unknown> = {}) => ({ topic, n, synthetic: false, unknown: false, ...over })

  it('counts per topic including none, and per clock state with the shared SLA rules', async () => {
    // late2 is answered five minutes after it opens, so its response clock is `met` whatever hour the suite runs in; late and late2 opened 20 days ago, far past 16 working hours.
    queryRaw
      .mockResolvedValueOnce([group('complaint', 2), group(null, 1)])
      .mockResolvedValueOnce([row({ id: 'late', opened_at: ago(24 * 20) }), row({ id: 'fresh', opened_at: new Date() }), row({ id: 'late2', opened_at: ago(24 * 20), first_response_at: new Date(ago(24 * 20).getTime() + 5 * 60_000) })])
    const out = await ops.summary('TC')
    expect(out.open).toBe(3)
    expect(out.byTopic).toMatchObject({ complaint: 2, none: 1, health: 0 })
    expect(out.sla.response.breached).toBe(1)
    expect(out.sla.resolution.breached).toBe(2)
    expect(out.partial).toBe(false)
    expect(out.dataStatus).toBe('real')
    expect(Object.keys(out).sort()).toEqual(['byTopic', 'dataStatus', 'open', 'partial', 'scanned', 'sla'])
  })

  it('says partial when more open tickets than the scan limit exist, and scans exactly the limit', async () => {
    queryRaw.mockResolvedValueOnce([group(null, SLA_SCAN_LIMIT + 1)]).mockResolvedValueOnce(Array.from({ length: SLA_SCAN_LIMIT + 1 }, (_, i) => row({ id: `t${i}`, opened_at: new Date() })))
    const out = await ops.summary('TC')
    expect(out.partial).toBe(true)
    expect(out.scanned).toBe(SLA_SCAN_LIMIT)
    expect(out.open).toBe(SLA_SCAN_LIMIT + 1)
  })

  it('dataStatus: synthetic wins, no open ticket or an unknown one is insufficient_evidence, never real by default', async () => {
    queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    expect((await ops.summary('TC')).dataStatus).toBe('insufficient_evidence')
    queryRaw.mockResolvedValueOnce([group('health', 1, { unknown: true }), group(null, 1, { synthetic: true })]).mockResolvedValueOnce([])
    expect((await ops.summary('TC')).dataStatus).toBe('synthetic')
    queryRaw.mockResolvedValueOnce([group('health', 1, { unknown: true })]).mockResolvedValueOnce([])
    expect((await ops.summary('TC')).dataStatus).toBe('insufficient_evidence')
  })

  it('both reads are scoped by the cooperative and join the session on both keys', async () => {
    queryRaw.mockResolvedValue([])
    await ops.summary('TC')
    expect(sql(queryRaw.mock.calls[0])).toContain('s.htx_code = t.htx_code')
    for (const c of queryRaw.mock.calls) expect(sql(c)).toContain('htx_code =')
  })
})

describe('stats', () => {
  const ops = new PostgresCareTicketOps()
  it('no tickets: no response rate, no average, insufficient_evidence', async () => {
    queryRaw.mockResolvedValueOnce([])
    const out = await ops.stats('TC', '2026-12-01', '2026-12-08')
    expect(out.csat).toEqual({ asked: 0, responded: 0, responseRate: null, average: null, distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } })
    expect(out.dataStatus).toBe('insufficient_evidence')
    expect(out.window).toEqual({ from: '2026-12-01', to: '2026-12-08', tz: 'Asia/Ho_Chi_Minh' })
  })

  it('the average counts only tickets with a score; a synthetic ticket makes the whole synthetic', async () => {
    queryRaw.mockResolvedValueOnce([
      row({ id: 'a', feedback_asked_at: ago(1), csat_score: 5, data_status: 'real' }),
      row({ id: 'b', feedback_asked_at: ago(1), csat_score: null, data_status: 'real' }),
      row({ id: 'c', feedback_asked_at: null, csat_score: 3, data_status: null }),
    ])
    const real = await ops.stats('TC', '2026-12-01', '2026-12-08')
    expect(real.csat).toMatchObject({ asked: 2, responded: 2, average: 4, responseRate: 1 })
    expect(real.dataStatus).toBe('real')
    queryRaw.mockResolvedValueOnce([row({ csat_score: 4, feedback_asked_at: ago(1), data_status: 'synthetic' })])
    expect((await ops.stats('TC', '2026-12-01', '2026-12-08')).dataStatus).toBe('synthetic')
  })

  it('counts the tickets by how they ended and the clocks by state', async () => {
    queryRaw.mockResolvedValueOnce([
      row({ id: 'o', first_response_at: ago(0.5) }),
      row({ id: 'p', paused_at: ago(0.2) }),
      row({ id: 'r', status: 'closed', close_kind: 'resolved', closed_at: ago(0.1), first_response_at: ago(0.5), opened_at: ago(0.6) }),
      row({ id: 'x', status: 'closed', close_kind: 'released', closed_at: ago(0.1) }),
      row({ id: 's', status: 'closed', close_kind: 'source_closed', closed_at: ago(0.1) }),
    ])
    const out = await ops.stats('TC', '2026-12-01', '2026-12-08')
    expect(out.tickets).toEqual({ opened: 5, open: 2, resolved: 1, released: 1, sourceClosed: 1 })
    expect(out.resolutionSla.paused).toBe(1)
    expect(out.resolutionSla.met).toBe(1)
    expect(out.responseSla.met + out.responseSla.breached + out.responseSla.pending).toBe(3) // released and source_closed without an answer do not count
  })

  it('refuses a window of more than 92 days, an empty or backwards one and a malformed day', async () => {
    await expect(ops.stats('TC', '2026-01-01', '2026-06-01')).rejects.toMatchObject({ name: 'ValidationError' })
    await expect(ops.stats('TC', '2026-12-08', '2026-12-08')).rejects.toMatchObject({ name: 'ValidationError' })
    await expect(ops.stats('TC', '2026-12-08', '2026-12-01')).rejects.toMatchObject({ name: 'ValidationError' })
    await expect(ops.stats('TC', '2026-12-1', '2026-12-08')).rejects.toMatchObject({ name: 'ValidationError' })
    expect(queryRaw).not.toHaveBeenCalled()
  })
})

describe('the satisfaction ask and the customer-message resume', () => {
  const base = { htxCode: 'TC', sessionId: 's-1', sessionAssignee: 'u1', actor: { id: 'u1', role: 'manager' as const }, proof: 'Đã gọi lại và xử lý xong' }
  const resolveWith = (ask: Record<string, unknown> | null) => {
    queryRaw.mockResolvedValueOnce([{ id: 't1', owner_user_id: 'u1' }]).mockResolvedValueOnce([{ ok: false }]).mockResolvedValueOnce(ask ? [ask] : [])
  }

  it('a Telegram customer gets the ask and the ticket is marked, once', async () => {
    resolveWith({ channel: 'telegram', chat_id: '555', htx_name: 'HTX Chè' })
    expect(await resolveLiveTicket(tx as never, base)).toBe('ok')
    const inserts = executeRaw.mock.calls.filter((c) => sql(c).includes('telegram_outbox'))
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toContain(CSAT_ASK_TEXT('HTX Chè'))
    expect(executeRaw.mock.calls.some((c) => sql(c).includes('SET feedback_asked_at = now()') && sql(c).includes('htx_code ='))).toBe(true)
  })

  it('no ask for a Zalo ticket, an opted-out customer or a ticket already asked (the select returns nothing)', async () => {
    resolveWith({ channel: 'zalo', chat_id: 'z1', htx_name: 'HTX Chè' })
    await resolveLiveTicket(tx as never, base)
    resolveWith(null)
    await resolveLiveTicket(tx as never, base)
    expect(executeRaw.mock.calls.some((c) => sql(c).includes('telegram_outbox'))).toBe(false)
    expect(executeRaw.mock.calls.some((c) => sql(c).includes('feedback_asked_at'))).toBe(false)
  })

  it('the ask text is the agreed one', () => {
    expect(CSAT_ASK_TEXT('HTX Chè')).toBe('[HTX Chè] Yêu cầu của bạn đã được xử lý. Bạn hài lòng ở mức nào? Trả lời một số từ 1 (không hài lòng) đến 5 (rất hài lòng). Nhắn /dung nếu không muốn nhận tin.')
  })

  it('a customer message resumes a paused ticket and sends nothing with the switch off', async () => {
    delete process.env.DXOS_CARE_TICKETS
    await resumeOnCustomerMessage(tx as never, 'TC', 's1')
    expect(queryRaw).not.toHaveBeenCalled()
    expect(executeRaw).not.toHaveBeenCalled()
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValueOnce([])
    await resumeOnCustomerMessage(tx as never, 'TC', 's1')
    expect(executeRaw).not.toHaveBeenCalled()
    queryRaw.mockResolvedValueOnce([{ id: 't1', paused_at: ago(30), db_now: new Date() }])
    await resumeOnCustomerMessage(tx as never, 'TC', 's1')
    expect(emitEvent).toHaveBeenCalledWith(tx, expect.objectContaining({ topic: 'care.ticket.resumed', payload: { ticket_id: 't1', by: 'customer_message' } }))
  })
})

describe('the reopen race mapping looks at the constraint name only', () => {
  it('an unrelated error whose text holds 23505 digits (for instance in a uuid) stays a plain error', async () => {
    queryRaw.mockResolvedValueOnce([row({ status: 'closed', close_kind: 'resolved', closed_at: ago(1) })]).mockResolvedValueOnce([{ ok: false }])
    executeRaw.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('timeout on ticket 4b7e23505-aaaa'))
    await expect(new PostgresCareTicketOps().reopen('TC', 't1', actor, 'other')).rejects.toThrow('timeout')
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresCareReplyWriter } from '@/infrastructure/db/care/PostgresCareReplyWriter'

const queryRaw = jest.fn()
const executeRaw = jest.fn()
const emitEvent = jest.fn()
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: (...a: unknown[]) => emitEvent(...a) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $transaction: (fn: (tx: unknown) => unknown) => fn({ $executeRaw: (...a: unknown[]) => executeRaw(...a), $queryRaw: (...a: unknown[]) => queryRaw(...a) }) },
}))

const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')
const executed = () => executeRaw.mock.calls.map(sqlOf)
const lockRow = (over: Record<string, unknown> = {}) => ({ status: 'handed_off', channel: 'telegram', external_user_id: '555', turn_count: 4, assigned_to: 'u1', handoff_reason: null, htx_name: null, ...over })
const officer = { id: 'u1', role: 'officer' as const }
const manager = { id: 'm1', role: 'manager' as const }
const PROOF = 'Đã gọi lại khách và xử lý xong'
const writer = new PostgresCareReplyWriter()

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
  process.env.DXOS_CARE_TICKETS = '1'
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

it('a take-over opens the live ticket for the person who took over, after the session changed', async () => {
  queryRaw.mockResolvedValue([lockRow({ status: 'open', assigned_to: null })])
  expect(await writer.takeOver('TC', 's-1', officer)).toBe('ok')
  const all = executed()
  const session = all.findIndex((s) => s.includes("status = 'handed_off', assigned_to"))
  const ticket = all.findIndex((s) => s.includes('INSERT INTO platform.care_tickets'))
  expect(session).toBeGreaterThanOrEqual(0)
  expect(ticket).toBeGreaterThan(session)
})

it('a staff reply marks the first response on the live ticket', async () => {
  queryRaw.mockResolvedValue([lockRow()])
  expect(await writer.sendStaff({ htxCode: 'TC', sessionId: 's-1', staffId: 'u1', text: 'Chào' })).toBe('sent')
  expect(executed().some((s) => s.includes('first_response_at = now()'))).toBe(true)
})

it('a release closes the ticket as released in the same transaction', async () => {
  queryRaw.mockResolvedValue([lockRow()])
  expect(await writer.release('TC', 's-1', officer)).toBe('ok')
  const close = executeRaw.mock.calls.find((c) => sqlOf(c).includes('UPDATE platform.care_tickets SET status'))!
  expect(close.slice(1)).toEqual(['released', ['s-1'], 'TC', 'TC'])
})

describe('close', () => {
  const live = (owner: string | null = 'u1') => queryRaw.mockResolvedValueOnce([lockRow()]).mockResolvedValueOnce([{ id: 't-1', owner_user_id: owner }]).mockResolvedValue([{ ok: false }])

  it('without a live ticket it closes as it always did: no ticket statement, no event', async () => {
    queryRaw.mockResolvedValueOnce([lockRow()]).mockResolvedValueOnce([])
    expect(await writer.close('TC', 's-1', officer)).toBe('ok')
    expect(executed().some((s) => s.includes('UPDATE platform.care_tickets'))).toBe(false)
    expect(emitEvent).not.toHaveBeenCalled()
    expect(executed().some((s) => s.includes("SET status = 'closed', active_flow = NULL"))).toBe(true)
  })

  it('a refusal for missing evidence writes no session change, no audit row and no event', async () => {
    live()
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: 'ngắn' })).toBe('evidence_required')
    expect(executed().some((s) => /UPDATE platform|record_event/.test(s))).toBe(false)
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('someone else holding the session is refused before the evidence is even read', async () => {
    queryRaw.mockResolvedValueOnce([lockRow({ assigned_to: 'u9' })])
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('not_yours')
    expect(queryRaw).toHaveBeenCalledTimes(1)
  })

  it('resolves the ticket, then closes the session and its tasks, audits, and sends one event with ids only', async () => {
    live()
    expect(await writer.close('TC', 's-1', manager, { resolutionProofVi: PROOF })).toBe('ok')
    const all = executed()
    const ticket = all.findIndex((s) => s.includes("close_kind = 'resolved'"))
    const session = all.findIndex((s) => s.includes("SET status = 'closed', active_flow = NULL"))
    expect(ticket).toBeGreaterThanOrEqual(0)
    expect(session).toBeGreaterThan(ticket)
    expect(all.some((s) => s.includes("closed_reason = 'source_closed'"))).toBe(true)
    expect(queryRaw.mock.calls.some((c) => sqlOf(c).includes('audit.record_event'))).toBe(false)
    expect(all.concat(queryRaw.mock.calls.map(sqlOf)).some((s) => s.includes("audit.record_event('web', ?"))).toBe(true)
    expect(emitEvent).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(emitEvent.mock.calls[0][1])).not.toContain('xử lý xong')
  })
})

describe('closing a reopened ticket whose chat stays closed', () => {
  const closedSession = (assigned = 'u1') => lockRow({ status: 'closed', assigned_to: assigned })

  it('resolves only the ticket: one closed event, no session or task statement, no second question', async () => {
    queryRaw.mockResolvedValueOnce([closedSession()]).mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u1' }]).mockResolvedValueOnce([{ ok: false }]).mockResolvedValue([])
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('ok')
    const all = executed()
    expect(all.some((s) => s.includes("SET status = 'closed', close_kind = 'resolved'"))).toBe(true)
    expect(all.some((s) => s.includes('UPDATE platform.chat_sessions'))).toBe(false)
    expect(all.some((s) => s.includes('staff_tasks'))).toBe(false)
    expect(all.some((s) => s.includes('telegram_outbox'))).toBe(false)
    expect(emitEvent).toHaveBeenCalledTimes(1)
    expect(emitEvent.mock.calls[0][1]).toMatchObject({ topic: 'care.ticket.closed' })
  })

  it('needs the same proof, and another officer is refused like on a live session', async () => {
    queryRaw.mockResolvedValueOnce([closedSession()]).mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u1' }])
    expect(await writer.close('TC', 's-1', officer)).toBe('evidence_required')
    queryRaw.mockReset()
    queryRaw.mockResolvedValueOnce([closedSession('u9')]).mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u9' }])
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('not_yours')
    expect(executed().some((s) => s.includes("close_kind = 'resolved'"))).toBe(false)
  })

  it('a closed session with no live ticket, or with the switch off, is still a conflict; release and take-over stay refused', async () => {
    queryRaw.mockResolvedValueOnce([closedSession()]).mockResolvedValueOnce([])
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('conflict')
    delete process.env.DXOS_CARE_TICKETS
    queryRaw.mockReset()
    queryRaw.mockResolvedValueOnce([closedSession()])
    expect(await writer.close('TC', 's-1', officer)).toBe('conflict')
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValue([closedSession()])
    expect(await writer.release('TC', 's-1', officer)).toBe('conflict')
    expect(await writer.takeOver('TC', 's-1', officer)).toBe('conflict')
  })
})

describe('closing a reopened ticket judges the ticket owner, not the session assignee', () => {
  const noAssignee = () => lockRow({ status: 'closed', assigned_to: null })
  const owned = (owner: string | null) => queryRaw.mockResolvedValueOnce([noAssignee()]).mockResolvedValueOnce([{ id: 't-1', owner_user_id: owner }]).mockResolvedValueOnce([{ ok: false }]).mockResolvedValue([])

  it('an officer who is not the owner (session assignee NULL, owner the manager) is refused and nothing is written', async () => {
    owned('m1')
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('not_yours')
    expect(executed().filter((s) => !s.includes('set_config'))).toEqual([])
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('a NULL owner refuses an officer; the owner and a manager close it, with no session audit row', async () => {
    owned(null)
    expect(await writer.close('TC', 's-1', officer, { resolutionProofVi: PROOF })).toBe('not_yours')
    for (const [owner, actor] of [['u1', officer], ['u1', manager], [null, manager]] as const) {
      jest.clearAllMocks()
      queryRaw.mockReset()
      executeRaw.mockResolvedValue(1)
      owned(owner)
      expect(await writer.close('TC', 's-1', actor, { resolutionProofVi: PROOF })).toBe('ok')
      expect(executed().some((q) => q.includes('audit.record_event'))).toBe(false)
      expect(emitEvent).toHaveBeenCalledTimes(1)
    }
  })
})

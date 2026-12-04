/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { closeTicketsForSessions, ERASED_PROOF_VI, markFirstResponse, openLiveTicket, redactProofsOfCustomer, resolveLiveTicket } from '@/infrastructure/db/care/care-ticket-sql'

const executeRaw = jest.fn()
const queryRaw = jest.fn()
const emitEvent = jest.fn()
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: (...a: unknown[]) => emitEvent(...a) }))
const tx = { $executeRaw: (...a: unknown[]) => executeRaw(...a), $queryRaw: (...a: unknown[]) => queryRaw(...a) } as never
const text = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
  delete process.env.DXOS_CARE_TICKETS
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

const base = { htxCode: 'TC', sessionId: 's-1', sessionAssignee: 'u1' as string | null, actor: { id: 'u1', role: 'officer' as const } }

describe('with the switch off no statement is sent', () => {
  it.each([
    ['openLiveTicket', () => openLiveTicket(tx, 'TC', 's-1', 'u1')],
    ['closeTicketsForSessions', () => closeTicketsForSessions(tx, 'TC', ['s-1'], 'released')],
    ['markFirstResponse', () => markFirstResponse(tx, 'TC', 's-1')],
  ])('%s', async (_n, run) => {
    await run()
    expect(executeRaw).not.toHaveBeenCalled()
  })

  it('resolveLiveTicket answers none and reads nothing', async () => {
    expect(await resolveLiveTicket(tx, { ...base, proof: 'Đã gọi lại và xử lý xong' })).toBe('none')
    expect(queryRaw).not.toHaveBeenCalled()
    expect(executeRaw).not.toHaveBeenCalled()
    expect(emitEvent).not.toHaveBeenCalled()
  })
})

describe('with the switch on', () => {
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
  })

  it('openLiveTicket inserts from the handed-off session with the hand-off time in source_id and never raises on a repeat', async () => {
    await openLiveTicket(tx, 'TC', 's-1', null)
    expect(executeRaw).toHaveBeenCalledTimes(1)
    const sql = text(executeRaw.mock.calls[0])
    expect(sql).toContain('INSERT INTO platform.care_tickets')
    expect(sql).toContain("'handoff:' || s.id::text || ':' || extract(epoch FROM s.handed_off_at)::text")
    expect(sql).toContain("s.status = 'handed_off'")
    expect(sql).toContain('ON CONFLICT DO NOTHING')
    expect(sql).toContain("p.close_kind = 'resolved' AND p.closed_at >= now() - interval '7 days'")
    expect(executeRaw.mock.calls[0].slice(1)).toEqual([null, 's-1', 'TC'])
  })

  it('openLiveTicket sets the owner of the live ticket when the caller names one', async () => {
    await openLiveTicket(tx, 'TC', 's-1', 'u1')
    expect(executeRaw).toHaveBeenCalledTimes(2)
    const sql = text(executeRaw.mock.calls[1])
    expect(sql).toContain('UPDATE platform.care_tickets SET owner_user_id')
    expect(sql).toContain("status = 'open'")
    expect(executeRaw.mock.calls[1].slice(1)).toEqual(['u1', 's-1', 'TC', 'u1'])
  })

  it('closeTicketsForSessions closes only open tickets of the given sessions with the kind, in one statement', async () => {
    await closeTicketsForSessions(tx, null, ['a', 'b'], 'source_closed')
    expect(executeRaw).toHaveBeenCalledTimes(1)
    const sql = text(executeRaw.mock.calls[0])
    expect(sql).toContain("status = 'closed', close_kind = ?")
    expect(sql).toContain("WHERE status = 'open' AND session_id = ANY(?::uuid[])")
    expect(executeRaw.mock.calls[0].slice(1)).toEqual(['source_closed', ['a', 'b'], null, null])
    executeRaw.mockClear()
    await closeTicketsForSessions(tx, 'TC', [], 'released')
    expect(executeRaw).not.toHaveBeenCalled()
  })

  it('markFirstResponse sets the time once', async () => {
    await markFirstResponse(tx, 'TC', 's-1')
    const sql = text(executeRaw.mock.calls[0])
    expect(sql).toContain('first_response_at = now()')
    expect(sql).toContain('first_response_at IS NULL')
    expect(sql).toContain('htx_code = ?')
    expect(executeRaw.mock.calls[0].slice(1)).toEqual(['s-1', 'TC'])
  })

})

describe('resolveLiveTicket with the switch on', () => {
  const proof = 'Đã gọi lại khách và xử lý xong'
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u1' }]).mockResolvedValue([{ ok: false }])
  })

  it('no live ticket: none, and nothing is written', async () => {
    queryRaw.mockReset().mockResolvedValueOnce([])
    expect(await resolveLiveTicket(tx, { ...base, proof })).toBe('none')
    expect(executeRaw).not.toHaveBeenCalled()
  })

  it.each([[undefined], [''], ['   '], ['ngắn quá'], ['x'.repeat(501)], [' a '.repeat(2)]])('proof %j is evidence_required and writes nothing', async (value) => {
    expect(await resolveLiveTicket(tx, { ...base, proof: value })).toBe('evidence_required')
    expect(executeRaw).not.toHaveBeenCalled()
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('counts characters, not bytes: ten Vietnamese letters pass, 500 pass, 501 do not', async () => {
    expect(await resolveLiveTicket(tx, { ...base, proof: 'ưưưưưưưưưư' })).toBe('ok')
    queryRaw.mockReset().mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u1' }]).mockResolvedValue([{ ok: false }])
    expect(await resolveLiveTicket(tx, { ...base, proof: 'ư'.repeat(500) })).toBe('ok')
  })

  it('an officer closing an unowned ticket is ticket_no_owner; a manager becomes its owner', async () => {
    queryRaw.mockReset().mockResolvedValueOnce([{ id: 't-1', owner_user_id: null }])
    expect(await resolveLiveTicket(tx, { ...base, sessionAssignee: null, proof })).toBe('ticket_no_owner')
    expect(executeRaw).not.toHaveBeenCalled()
    queryRaw.mockReset().mockResolvedValueOnce([{ id: 't-1', owner_user_id: null }]).mockResolvedValue([{ ok: false }])
    expect(await resolveLiveTicket(tx, { ...base, sessionAssignee: null, actor: { id: 'm1', role: 'manager' }, proof })).toBe('ok')
    expect(executeRaw.mock.calls[0].slice(1)).toEqual(['m1', proof, 'm1', 't-1'])
  })

  it('a linked task still waiting for acceptance blocks the close', async () => {
    queryRaw.mockReset().mockResolvedValueOnce([{ id: 't-1', owner_user_id: 'u1' }]).mockResolvedValueOnce([{ ok: true }])
    expect(await resolveLiveTicket(tx, { ...base, proof })).toBe('open_acceptance_task')
    expect(executeRaw).not.toHaveBeenCalled()
  })

  it('resolves with the trimmed proof and sends an event of ids and the close kind only, never the proof', async () => {
    expect(await resolveLiveTicket(tx, { ...base, proof: `  ${proof}  ` })).toBe('ok')
    expect(text(executeRaw.mock.calls[0])).toContain("status = 'closed', close_kind = 'resolved'")
    expect(executeRaw.mock.calls[0].slice(1)).toEqual(['u1', proof, 'u1', 't-1'])
    expect(emitEvent).toHaveBeenCalledTimes(1)
    const event = emitEvent.mock.calls[0][1]
    expect(event).toEqual({ topic: 'care.ticket.closed', htxCode: 'TC', subject: 't-1', payload: { ticket_id: 't-1', session_id: 's-1', close_kind: 'resolved' } })
    expect(JSON.stringify(event)).not.toContain('xử lý xong')
  })
})

describe('redactProofsOfCustomer runs whatever the switch says', () => {
  beforeEach(() => {
    queryRaw.mockReset()
  })

  it.each([[undefined], ['1']])('sets the fixed placeholder on every ticket of the customer sessions, open or closed (switch %j)', async (flag) => {
    if (flag) process.env.DXOS_CARE_TICKETS = flag
    queryRaw.mockResolvedValue([{ ok: true }])
    expect(ERASED_PROOF_VI.length).toBeGreaterThanOrEqual(10)
    await redactProofsOfCustomer(tx, 'telegram', '42', 'u-7')
    expect(text(queryRaw.mock.calls[0])).toContain("to_regclass('platform.care_tickets') IS NOT NULL")
    expect(executeRaw).toHaveBeenCalledTimes(1)
    const sql = text(executeRaw.mock.calls[0])
    expect(sql).toContain('SET resolution_proof_vi = ?')
    expect(sql).toContain('channel = ? AND (external_user_id = ? OR linked_user_id = ?)')
    expect(sql).not.toContain("status = 'open'")
    expect(executeRaw.mock.calls[0].slice(1)).toEqual([ERASED_PROOF_VI, ERASED_PROOF_VI, 'telegram', '42', 'u-7'])
  })

  it('sends no statement that names the table when it does not exist, so the erasure transaction cannot fail on it', async () => {
    queryRaw.mockResolvedValue([{ ok: false }])
    await expect(redactProofsOfCustomer(tx, 'telegram', '42', null)).resolves.toBeUndefined()
    expect(queryRaw).toHaveBeenCalledTimes(1)
    expect(executeRaw).not.toHaveBeenCalled()
  })
})

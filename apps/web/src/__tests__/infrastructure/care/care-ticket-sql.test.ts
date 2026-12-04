/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { closeTicketsForSessions, markFirstResponse, openLiveTicket } from '@/infrastructure/db/care/care-ticket-sql'

const executeRaw = jest.fn()
const tx = { $executeRaw: (...a: unknown[]) => executeRaw(...a) } as never
const text = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
  delete process.env.DXOS_CARE_TICKETS
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe('with the switch off no statement is sent', () => {
  it.each([
    ['openLiveTicket', () => openLiveTicket(tx, 'TC', 's-1', 'u1')],
    ['closeTicketsForSessions', () => closeTicketsForSessions(tx, 'TC', ['s-1'], 'released')],
    ['markFirstResponse', () => markFirstResponse(tx, 's-1')],
  ])('%s', async (_n, run) => {
    await run()
    expect(executeRaw).not.toHaveBeenCalled()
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
    await markFirstResponse(tx, 's-1')
    const sql = text(executeRaw.mock.calls[0])
    expect(sql).toContain('first_response_at = now()')
    expect(sql).toContain('first_response_at IS NULL')
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'
import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'

const queryRaw = jest.fn()
const executeRaw = jest.fn()
const tx = { $queryRaw: (...a: unknown[]) => queryRaw(...a), $executeRaw: (...a: unknown[]) => executeRaw(...a) }
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: jest.fn().mockResolvedValue(1), emitEvents: jest.fn().mockResolvedValue([1]) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { ...{}, $queryRaw: (...a: unknown[]) => queryRaw(...a), $executeRaw: (...a: unknown[]) => executeRaw(...a), $transaction: (fn: (t: unknown) => unknown) => fn(tx) },
}))

const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')
const all = () => [...executeRaw.mock.calls, ...queryRaw.mock.calls].map(sqlOf)
const ticketStatements = () => all().filter((s) => s.includes('platform.care_tickets'))
const row = {
  id: 's-1', htx_code: 'TC', channel: 'telegram', external_user_id: '42', linked_user_id: null, workflow_kind: 'sales', status: 'handed_off', active_flow: null,
  active_step: null, collected_slots: {}, summary: '', summarized_turn: 0, turn_count: 3, last_message_at: new Date(), created_at: new Date(), updated_at: new Date(),
  assigned_to: 'u-9', handed_off_at: new Date(), handoff_reason: 'staff_takeover', summary_parts: null, last_customer_at: null, idle_notified_at: null,
}
const repo = new PostgresChatSessionRepository()

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe('switch off: not one ticket statement', () => {
  beforeEach(() => {
    delete process.env.DXOS_CARE_TICKETS
    queryRaw.mockResolvedValue([row])
  })
  it.each([
    ['handOff', () => repo.handOff('TC', 's-1', 'u-9', 'staff_takeover')],
    ['release', () => repo.release('TC', 's-1')],
    ['closeCareSession', () => repo.closeCareSession('TC', 's-1')],
    ['closeStaleHandedOff', () => repo.closeStaleHandedOff('TC', new Date())],
    ['optOutCustomer', () => repo.optOutCustomer('TC', 'telegram', '42')],
    ['eraseForUser', () => repo.eraseForUser('telegram', { externalUserId: '42' })],
  ])('%s', async (_n, run) => {
    await run()
    expect(ticketStatements()).toEqual([])
  })

  it('a task is written with a NULL ticket link: the lookup is guarded by false', async () => {
    queryRaw.mockResolvedValue([{ status: 'handed_off' }])
    await new PostgresStaffTaskRepository().createFromApproval({ htxCode: 'TC', proposalId: 'p-1', titleVi: 'x', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'A', sourceKind: 'care.handoff', sourceSessionId: 's-1', sourceProposalId: null })
    const insert = executeRaw.mock.calls.find((c) => sqlOf(c).includes('INSERT INTO platform.staff_tasks'))!
    expect(insert.slice(1)).toContain(false)
  })
})

describe('switch on', () => {
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValue([row])
  })

  it('a hand-off opens the ticket in the same transaction, with the assignee as owner', async () => {
    await repo.handOff('TC', 's-1', 'u-9', 'staff_takeover')
    expect(executeRaw.mock.calls.some((c) => sqlOf(c).includes('INSERT INTO platform.care_tickets') && c.includes('u-9'))).toBe(true)
  })

  it('a refused hand-off opens no ticket', async () => {
    queryRaw.mockResolvedValue([])
    await repo.handOff('TC', 's-1', 'u-9', 'staff_takeover')
    expect(ticketStatements()).toEqual([])
  })

  it('release closes the ticket as released, and only when the chat really went back', async () => {
    await repo.release('TC', 's-1')
    expect(executeRaw.mock.calls.find((c) => sqlOf(c).includes('UPDATE platform.care_tickets'))!.slice(1, 2)).toEqual(['released'])
    jest.clearAllMocks()
    queryRaw.mockResolvedValue([])
    await repo.release('TC', 's-1')
    expect(ticketStatements()).toEqual([])
  })

  it.each([
    ['closeCareSession', () => repo.closeCareSession('TC', 's-1')],
    ['closeStaleHandedOff', () => repo.closeStaleHandedOff('TC', new Date())],
    ['optOutCustomer', () => repo.optOutCustomer('TC', 'telegram', '42')],
    ['eraseForUser', () => repo.eraseForUser('telegram', { externalUserId: '42' })],
  ])('%s closes the ticket as source_closed next to the tasks', async (_n, run) => {
    queryRaw.mockResolvedValue([{ id: 's-1' }])
    await run()
    const calls = executeRaw.mock.calls.filter((c) => sqlOf(c).includes('UPDATE platform.care_tickets'))
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(1, 2)).toEqual(['source_closed'])
  })

  it('a task is linked to the live ticket of its session', async () => {
    queryRaw.mockResolvedValue([{ status: 'handed_off' }])
    await new PostgresStaffTaskRepository().createFromApproval({ htxCode: 'TC', proposalId: 'p-1', titleVi: 'x', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'A', sourceKind: 'care.handoff', sourceSessionId: 's-1', sourceProposalId: null })
    const insert = executeRaw.mock.calls.find((c) => sqlOf(c).includes('INSERT INTO platform.staff_tasks'))!
    expect(sqlOf(insert)).toContain("t.session_id = ?::uuid AND t.status = 'open'")
    expect(insert.slice(1)).toContain(true)
  })
})

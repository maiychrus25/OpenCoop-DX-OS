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
/** A call's SQL text and bindings with nested Prisma.sql fragments expanded in place (an empty fragment adds nothing). */
type Frag = { strings: readonly string[]; values: readonly unknown[] }
const isFrag = (v: unknown): v is Frag => typeof v === 'object' && v !== null && Array.isArray((v as Frag).strings) && Array.isArray((v as Frag).values)
function flat(strings: readonly string[], values: readonly unknown[]): { text: string; values: unknown[] } {
  let text = ''
  const out: unknown[] = []
  strings.forEach((part, i) => {
    text += part
    if (i >= values.length) return
    const v = values[i]
    if (isFrag(v)) {
      const inner = flat(v.strings, v.values)
      text += inner.text
      out.push(...inner.values)
    } else {
      text += '?'
      out.push(v)
    }
  })
  return { text: text.replace(/\s+/g, ' ').trim(), values: out }
}
const newTask = { htxCode: 'TC', proposalId: 'p-1', titleVi: 'x', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user' as const, assigneeRef: 'u1', assigneeName: 'A', sourceKind: 'care.handoff', sourceSessionId: 's-1', sourceProposalId: null }
// The task insert exactly as it was before care tickets (commit c3b76b16): same text, same bindings.
const BASE_INSERT =
  'INSERT INTO platform.staff_tasks (htx_code, title_vi, note_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, source_session_id, source_proposal_id, proposal_id, step_code, subject_kind, subject_id, needs_acceptance, goal_key, data_status) ' +
  "VALUES (?, ?, ?, ?::date, ?, ?, COALESCE((SELECT left(name, 80) FROM platform.staff_roster WHERE htx_code = ? AND staff_ref = ? AND ? = 'roster'), left(?, 80)), ?, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING"
const BASE_BINDINGS = ['TC', 'x', null, '2026-12-05', 'user', 'u1', 'TC', 'u1', 'user', 'A', 'care.handoff', 's-1', null, 'p-1', null, null, null, false, null, null]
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
  ])('%s', async (_n, run) => {
    await run()
    expect(ticketStatements()).toEqual([])
  })

  it('eraseForUser still replaces the proof text, and writes no other ticket statement', async () => {
    queryRaw.mockImplementation(async (...c: unknown[]) => (sqlOf(c).includes('to_regclass') ? [{ ok: true }] : [{ id: 's-1' }]))
    await repo.eraseForUser('telegram', { externalUserId: '42' })
    expect(ticketStatements().filter((s) => !s.includes('to_regclass') && !s.includes('SET resolution_proof_vi'))).toEqual([])
    expect(executeRaw.mock.calls.filter((c) => sqlOf(c).includes('SET resolution_proof_vi'))).toHaveLength(1)
  })

  it('the task insert is byte-identical to the one before care tickets: no column, no table, same bindings', async () => {
    queryRaw.mockResolvedValue([{ status: 'handed_off' }])
    await new PostgresStaffTaskRepository().createFromApproval(newTask)
    const call = executeRaw.mock.calls.find((c) => (c[0] as string[]).join('').includes('INSERT INTO platform.staff_tasks'))!
    const { text, values } = flat(call[0] as string[], call.slice(1))
    expect(text).toBe(BASE_INSERT)
    expect(values).toEqual(BASE_BINDINGS)
    expect(text).not.toContain('care_ticket')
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
    const calls = executeRaw.mock.calls.filter((c) => sqlOf(c).includes('UPDATE platform.care_tickets SET status'))
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(1, 2)).toEqual(['source_closed'])
  })

  it('eraseForUser replaces the proof text of the customer tickets in the same transaction', async () => {
    queryRaw.mockImplementation(async (...c: unknown[]) => (sqlOf(c).includes('to_regclass') ? [{ ok: true }] : [{ id: 's-1' }]))
    await repo.eraseForUser('telegram', { externalUserId: '42' })
    const calls = executeRaw.mock.calls.filter((c) => sqlOf(c).includes('SET resolution_proof_vi'))
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(1)).toEqual(['[Đã xoá theo yêu cầu của khách]', '[Đã xoá theo yêu cầu của khách]', 'telegram', '42', null])
  })

  it('a task is linked to the live ticket of its session', async () => {
    queryRaw.mockResolvedValue([{ status: 'handed_off' }])
    await new PostgresStaffTaskRepository().createFromApproval(newTask)
    const call = executeRaw.mock.calls.find((c) => (c[0] as string[]).join('').includes('INSERT INTO platform.staff_tasks'))!
    const { text, values } = flat(call[0] as string[], call.slice(1))
    expect(text).toContain('data_status, care_ticket_id)')
    expect(text).toContain("WHERE t.htx_code = ? AND t.session_id = ?::uuid AND t.status = 'open'))")
    expect(values.slice(BASE_BINDINGS.length)).toEqual(['TC', 's-1'])
    expect(values.slice(0, BASE_BINDINGS.length)).toEqual(BASE_BINDINGS)
  })
})

describe('erasing a customer opts them out of care messages, switch on or off', () => {
  it.each([['off', undefined], ['on', '1']])('switch %s: one statement marks every session of the customer, before the sessions close', async (_n, flag) => {
    if (flag) process.env.DXOS_CARE_TICKETS = flag
    else delete process.env.DXOS_CARE_TICKETS
    queryRaw.mockImplementation(async (...c: unknown[]) => (sqlOf(c).includes('to_regclass') ? [{ ok: true }] : [{ id: 's-1' }]))
    await repo.eraseForUser('telegram', { externalUserId: '42' })
    const marks = executeRaw.mock.calls.filter((c) => sqlOf(c).includes('SET care_opt_out = true'))
    expect(marks).toHaveLength(1)
    expect(sqlOf(marks[0])).toContain('WHERE channel = ? AND (external_user_id = ? OR linked_user_id = ?)')
    expect(marks[0].slice(1)).toEqual(['telegram', '42', null])
  })
})

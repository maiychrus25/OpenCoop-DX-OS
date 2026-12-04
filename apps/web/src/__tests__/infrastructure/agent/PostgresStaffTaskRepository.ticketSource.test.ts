/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'

const queryRaw = jest.fn()
const executeRaw = jest.fn()
const tx = { $queryRaw: (...a: unknown[]) => queryRaw(...a), $executeRaw: (...a: unknown[]) => executeRaw(...a) }
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a), $executeRaw: (...a: unknown[]) => executeRaw(...a), $transaction: (fn: (t: unknown) => unknown) => fn(tx) },
}))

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
const insertCall = () => executeRaw.mock.calls.find((c) => (c[0] as string[]).join('').includes('INSERT INTO platform.staff_tasks'))
const TICKET = '00000000-0000-4000-8000-0000000000c3'
const task = { htxCode: 'TC', proposalId: 'p-1', titleVi: 'x', noteVi: null, dueDate: '2026-12-08', assigneeKind: 'user' as const, assigneeRef: 'u1', assigneeName: 'A', sourceKind: 'care.ticket', sourceSessionId: null, sourceTicketId: TICKET, sourceProposalId: null }
const repo = new PostgresStaffTaskRepository()

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(1)
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe('a task whose source is a care ticket', () => {
  it('is refused as source_closed with the switch off, before any statement', async () => {
    delete process.env.DXOS_CARE_TICKETS
    expect(await repo.createFromApproval(task)).toBe('source_closed')
    expect(queryRaw).not.toHaveBeenCalled()
    expect(executeRaw.mock.calls.filter((c) => (c[0] as string[]).join('').includes('staff_tasks'))).toEqual([])
    expect(await repo.isSourceTicketOpen('TC', TICKET)).toBe(false)
  })

  it('is refused as source_closed when the ticket is closed or not of the cooperative (no row)', async () => {
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValueOnce([{ status: 'closed' }])
    expect(await repo.createFromApproval(task)).toBe('source_closed')
    queryRaw.mockResolvedValueOnce([])
    expect(await repo.createFromApproval(task)).toBe('source_closed')
    expect(insertCall()).toBeUndefined()
  })

  it('links the task to that ticket, looked up by cooperative and id', async () => {
    process.env.DXOS_CARE_TICKETS = '1'
    queryRaw.mockResolvedValueOnce([{ status: 'open' }])
    expect(await repo.createFromApproval(task)).toBe('created')
    const lookup = (queryRaw.mock.calls[0][0] as string[]).join('?').replace(/\s+/g, ' ')
    expect(lookup).toContain('WHERE id = ?::uuid AND htx_code = ?')
    expect(queryRaw.mock.calls[0].slice(1)).toEqual([TICKET, 'TC'])
    const { text, values } = flat(insertCall()![0] as string[], insertCall()!.slice(1))
    expect(text).toContain('data_status, care_ticket_id)')
    expect(text).toMatch(/\?, \?, \?\, \?::uuid\) ON CONFLICT DO NOTHING$/)
    expect(values.at(-1)).toBe(TICKET)
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { staffTaskCreateAction, SOURCE_CLOSED_MESSAGE } from '@/application/agent/actions/staff-task-create.action'

const mockCreate = jest.fn()
const mockTicketOpen = jest.fn()
const mockHandedOff = jest.fn()
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn().mockImplementation(() => ({ isActive: async () => true })) }))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({
  PostgresStaffTaskRepository: jest.fn().mockImplementation(() => ({
    createFromApproval: (...a: unknown[]) => mockCreate(...a),
    isSourceTicketOpen: (...a: unknown[]) => mockTicketOpen(...a),
    isSourceSessionHandedOff: (...a: unknown[]) => mockHandedOff(...a),
  })),
}))
jest.mock('@/infrastructure/db/notification/prisma-notification-repository', () => ({ PrismaNotificationRepository: jest.fn() }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn() }))
jest.mock('@/application/agent/actions/journal-evidence', () => ({ isEvidenceStale: jest.fn(async () => false) }))

const TICKET = '00000000-0000-4000-8000-0000000000c3'
const SESSION = '00000000-0000-4000-8000-0000000000b2'
const base = { title_vi: 'Gọi lại khách', assignee_ref: 'E1', due_date: '2026-12-08' }
const ctx = { requestedBy: null, proposalId: '00000000-0000-4000-8000-0000000000a1' }
const approver = { userId: 'mgr-1', role: 'manager', htxCode: 'TC', htxProfileId: 'p' } as never
const parse = (source: Record<string, unknown>) => staffTaskCreateAction.payloadSchema.safeParse({ ...base, source })

beforeEach(() => {
  jest.clearAllMocks()
  mockCreate.mockResolvedValue('created')
})

describe('staff.task.create with a ticket source', () => {
  it('accepts a ticket id alone and refuses it next to a session or a proposal id', () => {
    expect(parse({ kind: 'care.ticket', ticket_id: TICKET }).success).toBe(true)
    expect(parse({ kind: 'care.ticket', ticket_id: TICKET, session_id: SESSION }).success).toBe(false)
    expect(parse({ kind: 'care.ticket', ticket_id: TICKET, proposal_id: 'p-1' }).success).toBe(false)
    expect(parse({ kind: 'care.ticket', ticket_id: 'not-a-uuid' }).success).toBe(false)
  })

  it('the existing sources still parse', () => {
    expect(parse({ kind: 'care.handoff', session_id: SESSION }).success).toBe(true)
    expect(parse({ kind: 'harvest.approve', proposal_id: 'p-1' }).success).toBe(true)
    expect(parse({ kind: 'care.handoff', proposal_id: 'p-1', session_id: SESSION }).success).toBe(false)
  })

  it('has its own subject key', () => {
    const payload = parse({ kind: 'care.ticket', ticket_id: TICKET })
    expect(payload.success && staffTaskCreateAction.subjects(payload.data)).toEqual([`ticket:${TICKET}`])
  })

  it('is stale when the ticket is not open or not of the cooperative', async () => {
    const payload = parse({ kind: 'care.ticket', ticket_id: TICKET })
    if (!payload.success) throw new Error('payload')
    mockTicketOpen.mockResolvedValueOnce(false)
    expect(await staffTaskCreateAction.isStale!(payload.data, [] as never, { htxCode: 'TC', loaders: {} } as never)).toBe(SOURCE_CLOSED_MESSAGE)
    expect(mockTicketOpen).toHaveBeenCalledWith('TC', TICKET)
  })

  it('passes the ticket id to the repository, and source_closed is refused', async () => {
    const payload = parse({ kind: 'care.ticket', ticket_id: TICKET })
    if (!payload.success) throw new Error('payload')
    await staffTaskCreateAction.execute(payload.data, approver, ctx as never)
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ sourceTicketId: TICKET, sourceSessionId: null }))
    mockCreate.mockResolvedValueOnce('source_closed')
    await expect(staffTaskCreateAction.execute(payload.data, approver, ctx as never)).rejects.toThrow(SOURCE_CLOSED_MESSAGE)
  })

  it('a session source passes no ticket id', async () => {
    const payload = parse({ kind: 'care.handoff', session_id: SESSION })
    if (!payload.success) throw new Error('payload')
    await staffTaskCreateAction.execute(payload.data, approver, ctx as never)
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ sourceTicketId: null, sourceSessionId: SESSION }))
  })
})

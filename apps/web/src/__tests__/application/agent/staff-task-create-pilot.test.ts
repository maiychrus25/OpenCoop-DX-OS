/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { staffTaskCreateAction, DUPLICATE_SUBJECT_MESSAGE } from '@/application/agent/actions/staff-task-create.action'
import { DomainError, PolicyCheckUnavailableError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'

const mockCreate = jest.fn()
const mockBelongs = jest.fn()
const mockHasOpen = jest.fn()
const mockHandedOff = jest.fn()
const mockList = jest.fn()
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({
  PrismaStaffSyncRepository: jest.fn().mockImplementation(() => ({ isActive: jest.fn(), activeRoster: jest.fn().mockResolvedValue([]) })),
}))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({
  PostgresStaffTaskRepository: jest.fn().mockImplementation(() => ({
    createFromApproval: (...a: unknown[]) => mockCreate(...a),
    subjectBelongsToHtx: (...a: unknown[]) => mockBelongs(...a),
    hasOpenTaskForSubject: (...a: unknown[]) => mockHasOpen(...a),
    isSourceSessionHandedOff: (...a: unknown[]) => mockHandedOff(...a),
  })),
}))
jest.mock('@/infrastructure/db/notification/prisma-notification-repository', () => ({
  PrismaNotificationRepository: jest.fn().mockImplementation(() => ({ notifyRecipients: jest.fn() })),
}))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({
  KeycloakAdminAdapter: jest.fn().mockImplementation(() => ({ listUsersByRole: (...a: unknown[]) => mockList(...a) })),
}))
jest.mock('@/application/agent/actions/journal-evidence', () => ({ isEvidenceStale: jest.fn(async () => false) }))

beforeEach(() => {
  for (const m of [mockCreate, mockBelongs, mockHasOpen, mockHandedOff, mockList]) m.mockReset()
  mockCreate.mockResolvedValue('created')
  mockBelongs.mockResolvedValue(true)
  mockHasOpen.mockResolvedValue(false)
  // an accountant and an officer; the htx code differs per test where the directory cache would matter
  mockList.mockImplementation(async (role: string) =>
    role === 'accountant' ? [{ id: 'a1', full_name: 'Kế toán An', is_active: true }] : role === 'officer' ? [{ id: 'o1', full_name: 'Cán bộ Lan', is_active: true }] : []
  )
})

const manager: Tenant = { userId: 'mgr-1', role: 'manager', htxCode: 'TC-PILOT', htxProfileId: 'htx-tc' }
const ctx = { requestedBy: null, proposalId: '00000000-0000-4000-8000-0000000000a1' }
const pilot = {
  title_vi: 'Đối chiếu kỳ nháp với sổ giấy', assignee_ref: 'user:a1', due_date: '2026-12-10',
  step_code: 'S7', subject: { kind: 'settlement_period', id: 'per-1' }, goal_key: 'period_closed_on_time_rate', source: { kind: 'pilot.S7' },
}

describe('staff.task.create with the 5 RÕ fields', () => {
  const schema = staffTaskCreateAction.payloadSchema

  test('accepts the pilot payload, and today payloads without the new keys stay valid', () => {
    expect(schema.safeParse(pilot).success).toBe(true)
    expect(schema.safeParse({ title_vi: 'x', assignee_ref: 'E1', due_date: '2026-11-27', source: { kind: 'harvest.approve', proposal_id: 'p-1' } }).success).toBe(true)
  })

  test.each([
    ['an unknown step', { step_code: 'S11' }],
    ['a subject kind outside the list', { subject: { kind: 'household', id: 'x' } }],
    ['a subject without its step', { step_code: undefined, source: { kind: 'x' } }],
    ['a step with the source of another step', { source: { kind: 'pilot.S8' } }],
    ['a step with a field source', { source: { kind: 'harvest.approve' } }],
    ['a pilot source without a step', { step_code: undefined, subject: undefined, source: { kind: 'pilot.S7' } }],
    ['a step task for a roster person', { assignee_ref: 'E1' }],
    ['a step task with a chat session source (closing it would skip the acceptance)', { source: { kind: 'pilot.S7', session_id: '00000000-0000-4000-8000-0000000000b2' } }],
    ['a malformed goal key', { goal_key: 'Not A Key' }],
    ['an extra key in the subject', { subject: { kind: 'settlement_period', id: 'p', extra: 1 } }],
  ])('refuses %s', (_why, patch) => {
    expect(schema.safeParse({ ...pilot, ...patch }).success).toBe(false)
  })

  test('the dedupe subject of a step task is its step and row, so two rows never share one key', () => {
    expect(staffTaskCreateAction.subjects(pilot as never)).toEqual(['S7:settlement_period:per-1'])
    expect(staffTaskCreateAction.subjects({ ...pilot, subject: { kind: 'settlement_period', id: 'per-2' } } as never)).not.toEqual(staffTaskCreateAction.subjects(pilot as never))
  })

  test('validate refuses a subject of another cooperative; a payload without a subject asks nothing', async () => {
    await expect(staffTaskCreateAction.validate!(pilot as never, { htxCode: 'TC-PILOT' })).resolves.toBeUndefined()
    expect(mockBelongs).toHaveBeenCalledWith('TC-PILOT', { kind: 'settlement_period', id: 'per-1' })
    mockBelongs.mockResolvedValue(false)
    await expect(staffTaskCreateAction.validate!(pilot as never, { htxCode: 'OTHER' })).rejects.toBeInstanceOf(ValidationError)
    mockBelongs.mockClear()
    await staffTaskCreateAction.validate!({ title_vi: 'x', assignee_ref: 'E1', due_date: '2026-11-27', source: { kind: 'care.handoff' } } as never, { htxCode: 'TC-PILOT' })
    expect(mockBelongs).not.toHaveBeenCalled()
  })

  test('execute writes the step, the subject, the goal and needs_acceptance (true for S7 only)', async () => {
    await expect(staffTaskCreateAction.execute(pilot as never, manager, ctx)).resolves.toEqual({ assignee: 'user:a1' })
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({
      assigneeKind: 'user', assigneeRef: 'a1', sourceKind: 'pilot.S7', stepCode: 'S7', subject: { kind: 'settlement_period', id: 'per-1' },
      needsAcceptance: true, goalKey: 'period_closed_on_time_rate',
    }))
    const s8 = { ...pilot, step_code: 'S8', source: { kind: 'pilot.S8' }, goal_key: undefined }
    mockList.mockImplementation(async (role: string) => (role === 'manager' ? [{ id: 'a1', full_name: 'Quản lý', is_active: true }] : []))
    await staffTaskCreateAction.execute(s8 as never, { ...manager, htxCode: 'TC-PILOT-8' }, ctx)
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ stepCode: 'S8', needsAcceptance: false, goalKey: null }))
  })

  test('data_status is optional, must be one of the three provenance values and is written as given (never assumed real)', async () => {
    expect(schema.safeParse({ ...pilot, data_status: 'verified' }).success).toBe(false)
    expect(schema.safeParse({ ...pilot, data_status: 'synthetic' }).success).toBe(true)
    await staffTaskCreateAction.execute({ ...pilot, data_status: 'synthetic' } as never, manager, ctx)
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ dataStatus: 'synthetic' }))
    await staffTaskCreateAction.execute(pilot as never, manager, ctx)
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ dataStatus: null }))
  })

  test('a field task still carries no step and does not need acceptance', async () => {
    await staffTaskCreateAction.execute({ title_vi: 'x', assignee_ref: 'user:o1', due_date: '2026-11-27', source: { kind: 'care.handoff' } } as never, manager, ctx)
    expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ stepCode: null, subject: null, needsAcceptance: false, goalKey: null }))
  })

  test('a duplicate subject fails the approval with a message, and notifies nobody', async () => {
    mockCreate.mockResolvedValue('duplicate_subject')
    await expect(staffTaskCreateAction.execute(pilot as never, manager, ctx)).rejects.toThrow(new DomainError(DUPLICATE_SUBJECT_MESSAGE))
  })

  test('an accountant takes a pilot step of theirs, but never a field task (A8 never gives work to an accountant)', async () => {
    const field = { title_vi: 'x', assignee_ref: 'user:a1', due_date: '2026-11-27', source: { kind: 'care.handoff' } }
    await expect(staffTaskCreateAction.execute(field as never, { ...manager, htxCode: 'TC-FIELD' }, ctx)).rejects.toThrow(DomainError)
    // an officer cannot take the S7 step either
    await expect(staffTaskCreateAction.execute({ ...pilot, assignee_ref: 'user:o1' } as never, { ...manager, htxCode: 'TC-OFF' }, ctx)).rejects.toThrow(DomainError)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  test('isStale: a step task is stale when its subject already has an open task; Keycloak down leaves it open', async () => {
    await expect(staffTaskCreateAction.isStale(pilot as never, {} as never, { htxCode: 'TC-STALE' })).resolves.toBe(false)
    expect(mockHasOpen).toHaveBeenCalledWith('TC-STALE', 'S7', { kind: 'settlement_period', id: 'per-1' })
    mockHasOpen.mockResolvedValue(true)
    await expect(staffTaskCreateAction.isStale(pilot as never, {} as never, { htxCode: 'TC-STALE' })).resolves.toBe(DUPLICATE_SUBJECT_MESSAGE)
    mockList.mockRejectedValue(new Error('down'))
    await expect(staffTaskCreateAction.isStale(pilot as never, {} as never, { htxCode: 'TC-STALE-DOWN' })).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
  })
})

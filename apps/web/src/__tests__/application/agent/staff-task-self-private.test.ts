/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// R2: a staff.task.self proposal is private to the person who made it; for anyone else it is an unknown id.
import { accountantKinds, canSeeKind, getAction } from '@/application/agent/action-catalog'
import { staffTaskSelfAction } from '@/application/agent/actions/staff-task-self.action'
import { BatchDecideProposalsUseCase } from '@/application/agent/BatchDecideProposalsUseCase'
import { DecideProposalUseCase } from '@/application/agent/DecideProposalUseCase'
import { evidenceDigest } from '@/domain/agent/evidence'
import type { Proposal } from '@/domain/agent/proposal'
import { NotFoundError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'
import { auth } from '@/auth'
import { GET as detail } from '@/app/api/agent/proposals/[id]/route'
import { requireTenant } from '@/lib/api/tenant'

const mockCreateFromNote = jest.fn()
jest.mock('@/infrastructure/db/notes/PostgresNoteTaskRepository', () => ({
  PostgresNoteTaskRepository: jest.fn().mockImplementation(() => ({ createFromNote: (...a: unknown[]) => mockCreateFromNote(...a) })),
}))
let stored: Proposal | null = null
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn().mockImplementation(() => ({ findById: async () => stored })) }))
jest.mock('@/application/agent/journal-subjects', () => ({ ...jest.requireActual('@/application/agent/journal-subjects'), loadJournalSubjects: async () => new Map() }))
jest.mock('@/application/agent/autopilot/manager-activity', () => ({ touchManagerActivity: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PrismaMoneyRequestReader', () => ({ isMoneyRequestWritten: jest.fn() }))

const ID = '00000000-0000-4000-8000-0000000000a1'
const payload = {
  note_id: '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11', title_vi: 'Gọi khách', priority: 'must', due_date: '2099-01-01', done_when_vi: 'Xong',
  assignee_ref: 'user:u1', assignee_name: 'Lan', data_status: 'real',
}
const own: Proposal = {
  id: ID, htxCode: 'TC', runId: null, agent: 'assistant', kind: 'staff.task.self', payload, reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) },
  confidence: null, risk: 'low', status: 'proposed', origin: 'user', requestedBy: 'u1', requestedByName: 'Lan', requestedByRole: 'manager', dedupeKey: 'k',
  createdAt: new Date('2026-12-04T00:00:00Z'), expiresAt: new Date('2099-12-31T00:00:00Z'), decidedBy: null, decidedByName: null,
  decidedAt: null, decisionChannel: null, decisionNote: null, editedPayload: null, executedAt: null, result: null,
}
const tenantOf = (userId: string, role: Tenant['role'] = 'manager'): Tenant => ({ userId, role, htxCode: 'TC', htxProfileId: 'h1' })
const others: [string, Tenant][] = [
  ['a manager', tenantOf('u2', 'manager')],
  ['an officer', tenantOf('o1', 'officer')],
  ['an accountant', tenantOf('a1', 'accountant')],
  // the approver is the assignee of the payload but not the requester: only the requester check can refuse this one
  ['the assignee who is not the requester', tenantOf('u9', 'manager')],
]

beforeEach(() => {
  mockCreateFromNote.mockReset()
  mockCreateFromNote.mockResolvedValue({ outcome: 'created', taskId: 'task-1' })
  stored = own
})

function decideSetup(proposal: Proposal) {
  const repo = {
    findById: jest.fn(async () => proposal), claim: jest.fn(async () => true), markRejected: jest.fn(async () => true), markStale: jest.fn(), markExpired: jest.fn(),
    markExecuted: jest.fn(async () => true), markFailed: jest.fn(async () => true), markBookkeepingPending: jest.fn(),
  }
  return { repo, useCase: new DecideProposalUseCase(repo as never, undefined, undefined, undefined, undefined, jest.fn()) }
}

describe.each(others)('%s who is not the requester', (_name, tenant) => {
  it.each(['approve', 'reject'] as const)('gets the unknown-id answer on decide (%s): nothing claimed, rejected, failed or written', async (decision) => {
    const { repo, useCase } = decideSetup(own)
    await expect(useCase.execute({ proposalId: ID, tenant, userName: 'X', decision, note: 'không', channel: 'web' })).rejects.toThrow(new NotFoundError('Không tìm thấy đề xuất'))
    for (const write of [repo.claim, repo.markRejected, repo.markStale, repo.markExpired, repo.markExecuted, repo.markFailed, repo.markBookkeepingPending]) expect(write).not.toHaveBeenCalled()
    expect(mockCreateFromNote).not.toHaveBeenCalled()
  })

  it('gets not_found on batch decide, and the item does not make a mixed-kind batch', async () => {
    const decide = jest.fn(async () => ({ outcome: 'executed', result: {} }))
    const other = { ...own, id: '00000000-0000-4000-8000-0000000000b2', kind: 'notification.internal', origin: 'agent' as const, requestedBy: null }
    const rows: Record<string, Proposal> = { [ID]: own, [other.id]: other }
    const useCase = new BatchDecideProposalsUseCase(decide, { findById: async (_h: string, id: string) => rows[id] ?? null })
    const results = await useCase.execute({ ids: [ID, other.id], decision: 'approve', tenant, userName: 'X' }).catch((e) => e)
    expect(results).not.toBeInstanceOf(Error)
    expect(results[0]).toEqual({ id: ID, outcome: 'not_found' })
    expect(decide).not.toHaveBeenCalledWith(expect.objectContaining({ proposalId: ID }))
  })

  it('gets the same 404 as for an unknown id on the detail route', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: tenant.userId } })
    ;(requireTenant as jest.Mock).mockResolvedValue(tenant)
    const known = await detail(new Request('http://web/x'), { params: { id: ID } })
    stored = null
    const unknown = await detail(new Request('http://web/x'), { params: { id: ID } })
    expect(known.status).toBe(404)
    expect(await known.json()).toEqual(await unknown.json())
  })
})

describe('the requester', () => {
  it('still decides it and the task is written', async () => {
    const { useCase } = decideSetup(own)
    expect(await useCase.execute({ proposalId: ID, tenant: tenantOf('u1'), userName: 'Lan', decision: 'approve', channel: 'web' })).toMatchObject({ outcome: 'executed' })
    expect(mockCreateFromNote).toHaveBeenCalledTimes(1)
  })

  it('reads it on the detail route', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1' } })
    ;(requireTenant as jest.Mock).mockResolvedValue(tenantOf('u1'))
    expect((await detail(new Request('http://web/x'), { params: { id: ID } })).status).toBe(200)
  })
})

describe('what the accountant lists', () => {
  it('the accountant can still decide their own (canSeeKind) but the kind is not in their list', () => {
    expect(canSeeKind(getAction('staff.task.self'), 'accountant')).toBe(true)
    expect(staffTaskSelfAction.requesterOnly).toBe(true)
    expect(accountantKinds('TC')).not.toContain('staff.task.self')
  })
})

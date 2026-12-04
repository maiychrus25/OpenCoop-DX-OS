/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ACTION_CATALOG } from '@/application/agent/action-catalog'
import { staffTaskCreateAction } from '@/application/agent/actions/staff-task-create.action'
import { SELF_ONLY_MESSAGE, staffTaskSelfAction, NOTE_ARCHIVED_MESSAGE, NOTE_CONVERTED_MESSAGE, NOTE_GONE_MESSAGE } from '@/application/agent/actions/staff-task-self.action'
import { autoEligibility } from '@/application/agent/autopilot/eligibility'
import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { DecideProposalUseCase } from '@/application/agent/DecideProposalUseCase'
import { evaluateProposalPolicy } from '@/application/agent/policy'
import { agentProfile, AGENT_REGISTRY, mayPropose } from '@/domain/agent/agent-registry'
import { evidenceDigest } from '@/domain/agent/evidence'
import type { Proposal } from '@/domain/agent/proposal'
import { DomainError, NotFoundError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'

const mockCreateFromNote = jest.fn()
jest.mock('@/infrastructure/db/notes/PostgresNoteTaskRepository', () => ({
  PostgresNoteTaskRepository: jest.fn().mockImplementation(() => ({ createFromNote: (...a: unknown[]) => mockCreateFromNote(...a) })),
}))

const NOTE = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const PROPOSAL = '00000000-0000-4000-8000-0000000000a1'
const me: Tenant = { userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'h1' }
const payload = {
  note_id: NOTE, title_vi: 'Gọi khách', priority: 'must' as const, due_date: '2026-12-10', done_when_vi: 'Khách đã xác nhận',
  assignee_ref: 'user:u1', assignee_name: 'Lan',
}
const asRequester = (sub: string, role: 'manager' | 'officer' | 'accountant' = 'manager') => ({ sub, name: 'Lan', role, at: '2026-12-04T00:00:00.000Z' })

beforeEach(() => {
  mockCreateFromNote.mockReset()
  mockCreateFromNote.mockResolvedValue({ outcome: 'created', taskId: 'task-1' })
})

describe('staff.task.self: what the kind is', () => {
  it('is low risk, no money, no food safety, user origin only, never automatic, for the three staff roles', () => {
    expect(ACTION_CATALOG['staff.task.self']).toBe(staffTaskSelfAction)
    expect(staffTaskSelfAction).toMatchObject({ risk: 'low', origins: ['user'], autonomy: 'never', starters: ['manager', 'officer', 'accountant'], approverRoles: ['manager', 'officer', 'accountant'] })
    expect(staffTaskSelfAction.money).toBeUndefined()
    expect(staffTaskSelfAction.foodSafety).toBeUndefined()
  })

  it('leaves staff.task.create exactly as it was: medium risk, a manager approves, agents only', () => {
    expect(staffTaskCreateAction).toMatchObject({ risk: 'medium', approverRoles: ['manager'], origins: ['agent'], autonomy: 'auto' })
  })

  it('is on no agent profile, so no agent may propose it', () => {
    expect(AGENT_REGISTRY.flatMap((profile) => profile.allowedKinds)).not.toContain('staff.task.self')
    for (const profile of AGENT_REGISTRY) expect(mayPropose(profile.agent, 'staff.task.self')).toBe(false)
    expect(agentProfile('app:any')).toMatchObject({ allowedKinds: ['app.any.*'] })
    expect(mayPropose('app:any', 'staff.task.self')).toBe(false)
  })

  it('is never eligible for the autopilot, even when the mode is on and the proposal looks harmless', () => {
    const candidate = { origin: 'user' as const, payload, evidence: { rows: [], sha256: evidenceDigest([]) }, policy: null }
    expect(autoEligibility(candidate, staffTaskSelfAction as never, { unlockedKinds: ['staff.task.self'] }).eligible).toBe(false)
  })

  it('refuses an agent-origin proposal at creation and stores nothing', async () => {
    const repo = { create: jest.fn(), createdSince: jest.fn() }
    const create = new CreateProposalUseCase(repo)
    const input = { htxCode: 'TC', kind: 'staff.task.self', payload, reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) } }
    await expect(create.execute({ ...input, agent: 'staff-tasks', origin: 'agent' })).rejects.toThrow(ValidationError)
    await expect(create.execute({ ...input, agent: 'assistant', origin: 'agent' })).rejects.toThrow(ValidationError)
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('refuses a payload that carries a field it does not know', () => {
    expect(staffTaskSelfAction.payloadSchema.safeParse({ ...payload, source_id: 'x' }).success).toBe(false)
    expect(staffTaskSelfAction.payloadSchema.safeParse({ ...payload, htx_code: 'OTHER' }).success).toBe(false)
    expect(staffTaskSelfAction.payloadSchema.safeParse(payload).success).toBe(true)
  })
})

describe('staff.task.self: the policy (the real evaluator)', () => {
  const run = (definition: typeof staffTaskSelfAction | typeof staffTaskCreateAction, deciderId: string, stage: 'create' | 'decide' = 'decide') =>
    evaluateProposalPolicy(
      { stage, definition: definition as never, payload, origin: 'user', risk: definition.risk, requesterRole: 'manager', requestedBy: 'u1', deciderId, actor: me },
      { check: jest.fn() }
    )

  it('lets the sender approve their own staff.task.self', async () => {
    const result = await run(staffTaskSelfAction, 'u1')
    expect(result.verdicts.filter((v) => v.outcome === 'block')).toEqual([])
    expect(result.verdicts).toContainEqual(expect.objectContaining({ rule: 'self_approval', outcome: 'allow' }))
  })

  it('still does NOT let the sender approve their own staff.task.create draft', async () => {
    const result = await run(staffTaskCreateAction, 'u1')
    expect(result.verdicts).toContainEqual(expect.objectContaining({ rule: 'self_approval', outcome: 'block' }))
  })

  it('refuses a farmer as the sender at creation (rbac)', async () => {
    const result = await evaluateProposalPolicy(
      { stage: 'create', definition: staffTaskSelfAction as never, payload, origin: 'user', risk: 'low', requesterRole: 'farmer', requestedBy: 'f1', deciderId: null, actor: me },
      { check: jest.fn() }
    )
    expect(result.verdicts).toContainEqual(expect.objectContaining({ rule: 'rbac', outcome: 'block' }))
  })
})

describe('staff.task.self: execute is the fence (the approver is the requester and the assignee)', () => {
  const ctx = (requestedBy: ReturnType<typeof asRequester> | null) => ({ requestedBy, proposalId: PROPOSAL })

  it('writes the task for the approver when requester, approver and assignee are one person', async () => {
    const result = await staffTaskSelfAction.execute(payload, me, ctx(asRequester('u1')))
    expect(result).toEqual({ task_id: 'task-1', source_kind: 'workspace.note', created: true })
    expect(mockCreateFromNote).toHaveBeenCalledWith(expect.objectContaining({
      htxCode: 'TC', userId: 'u1', role: 'manager', noteId: NOTE, proposalId: PROPOSAL, titleVi: 'Gọi khách', doneWhenVi: 'Khách đã xác nhận',
      priority: 'must', dueDate: '2026-12-10',
    }))
  })

  it.each([
    ['no requester (an agent proposal, or no stored role)', ctx(null), me, payload],
    ['another person approves', ctx(asRequester('u1')), { ...me, userId: 'u2' }, payload],
    ['the requester used another role', ctx(asRequester('u1', 'officer')), me, payload],
    ['the assignee is the approver but NOT the requester (only the requester check refuses it)', ctx(asRequester('u1')), { ...me, userId: 'u9' }, { ...payload, assignee_ref: 'user:u9' }],
    ['the assignee is someone else', ctx(asRequester('u1')), me, { ...payload, assignee_ref: 'user:u2' }],
    ['the assignee is a roster person', ctx(asRequester('u1')), me, { ...payload, assignee_ref: 'E1' }],
    ['a farmer approves', ctx(asRequester('u1')), { ...me, role: 'farmer' as never }, payload],
  ])('refuses and writes nothing: %s', async (_name, context, approver, body) => {
    await expect(staffTaskSelfAction.execute(body, approver, context)).rejects.toThrow(new DomainError(SELF_ONLY_MESSAGE))
    expect(mockCreateFromNote).not.toHaveBeenCalled()
  })

  it('reports the note outcomes as domain errors, never as a task', async () => {
    mockCreateFromNote.mockResolvedValueOnce({ outcome: 'note_missing' })
    await expect(staffTaskSelfAction.execute(payload, me, ctx(asRequester('u1')))).rejects.toThrow(NOTE_GONE_MESSAGE)
    mockCreateFromNote.mockResolvedValueOnce({ outcome: 'note_archived' })
    await expect(staffTaskSelfAction.execute(payload, me, ctx(asRequester('u1')))).rejects.toThrow(NOTE_ARCHIVED_MESSAGE)
    mockCreateFromNote.mockResolvedValueOnce({ outcome: 'already_converted', taskId: 't' })
    await expect(staffTaskSelfAction.execute(payload, me, ctx(asRequester('u1')))).rejects.toThrow(NOTE_CONVERTED_MESSAGE)
  })

  it('says the task was only linked when the task of the note existed already', async () => {
    mockCreateFromNote.mockResolvedValueOnce({ outcome: 'linked', taskId: 'task-9' })
    expect(await staffTaskSelfAction.execute(payload, me, ctx(asRequester('u1')))).toMatchObject({ task_id: 'task-9', created: false })
  })
})

describe('staff.task.self through the real decide use case', () => {
  const base: Proposal = {
    id: PROPOSAL, htxCode: 'TC', runId: null, agent: 'assistant', kind: 'staff.task.self', payload, reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) },
    confidence: null, risk: 'low', status: 'proposed', origin: 'user', requestedBy: 'u1', requestedByName: 'Lan', requestedByRole: 'manager', dedupeKey: 'k',
    createdAt: new Date('2026-12-04T00:00:00Z'), expiresAt: new Date('2099-12-31T00:00:00Z'), decidedBy: null, decidedByName: null,
    decidedAt: null, decisionChannel: null, decisionNote: null, editedPayload: null, executedAt: null, result: null,
  }
  const decide = (proposal: Proposal, tenant: Tenant) => {
    const repo = {
      findById: jest.fn(async () => proposal), claim: jest.fn(async () => true), markRejected: jest.fn(), markStale: jest.fn(), markExpired: jest.fn(),
      markExecuted: jest.fn(async () => true), markFailed: jest.fn(async () => true), markBookkeepingPending: jest.fn(),
    }
    return { repo, outcome: new DecideProposalUseCase(repo as never, undefined, undefined, undefined, undefined, jest.fn()).execute({ proposalId: PROPOSAL, tenant, userName: 'Lan', decision: 'approve', channel: 'web' }) }
  }

  it('the sender decides it and the task is written', async () => {
    const { repo, outcome } = decide(base, me)
    expect(await outcome).toMatchObject({ outcome: 'executed', result: { task_id: 'task-1' } })
    expect(repo.claim).toHaveBeenCalled()
    expect(mockCreateFromNote).toHaveBeenCalledTimes(1)
  })

  it('another person gets the unknown-id answer (R2): nothing is claimed, failed or written', async () => {
    const { repo, outcome } = decide(base, { ...me, userId: 'u2' })
    await expect(outcome).rejects.toThrow(NotFoundError)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(repo.markFailed).not.toHaveBeenCalled()
    expect(mockCreateFromNote).not.toHaveBeenCalled()
  })

  it('a proposal of another origin (no requester) is an unknown id for everyone, so it makes no task', async () => {
    const { outcome } = decide({ ...base, origin: 'agent', requestedBy: null, requestedByName: null, requestedByRole: null, agent: 'staff-tasks' }, me)
    await expect(outcome).rejects.toThrow(NotFoundError)
    expect(mockCreateFromNote).not.toHaveBeenCalled()
  })

  it('an autopilot decision is refused before anything runs', async () => {
    const repo = { findById: jest.fn(async () => base), claim: jest.fn(), markRejected: jest.fn(), markStale: jest.fn(), markExpired: jest.fn(), markExecuted: jest.fn(), markFailed: jest.fn(), markBookkeepingPending: jest.fn() }
    const outcome = await new DecideProposalUseCase(repo as never).execute({ proposalId: PROPOSAL, tenant: me, userName: 'x', decision: 'approve', channel: 'autopilot' })
    expect(outcome.outcome).toBe('policy_blocked')
    expect(repo.claim).not.toHaveBeenCalled()
    expect(mockCreateFromNote).not.toHaveBeenCalled()
  })
})

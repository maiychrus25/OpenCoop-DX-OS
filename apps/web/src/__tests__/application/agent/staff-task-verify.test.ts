/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ACTION_CATALOG } from '@/application/agent/action-catalog'
import { staffTaskCreateAction } from '@/application/agent/actions/staff-task-create.action'
import { staffTaskVerifyAction } from '@/application/agent/actions/staff-task-verify.action'
import { autoEligibility } from '@/application/agent/autopilot/eligibility'
import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { DecideProposalUseCase } from '@/application/agent/DecideProposalUseCase'
import { evaluateProposalPolicy } from '@/application/agent/policy'
import { AGENT_REGISTRY, mayPropose } from '@/domain/agent/agent-registry'
import { evidenceDigest } from '@/domain/agent/evidence'
import type { Proposal } from '@/domain/agent/proposal'
import { ASSIGNEE_ROLE_MESSAGE, doneWhenOf, REQUESTER_ONLY_MESSAGE, THIN_EVIDENCE_MESSAGE } from '@/domain/anomaly/verify-task'
import { DomainError, ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'

const voidRate = jest.fn()
const outOfBandRate = jest.fn()
const createForHypothesis = jest.fn()
const usersStrictWithRoles = jest.fn()
jest.mock('@/infrastructure/db/anomaly/PrismaAnomalySource', () => ({ PrismaAnomalySource: jest.fn(() => ({ voidRate, outOfBandRate })) }))
jest.mock('@/infrastructure/db/anomaly/PostgresVerifyTaskRepository', () => ({ PostgresVerifyTaskRepository: jest.fn(() => ({ createForHypothesis })) }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn() }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn() }))
jest.mock('@/application/agent/staff/StaffAssigneeDirectory', () => ({ StaffAssigneeDirectory: jest.fn(() => ({ usersStrictWithRoles })) }))

const PROPOSAL = '00000000-0000-4000-8000-0000000000b1'
const me: Tenant = { userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'h1', userName: 'Lan', enabledPacks: ['tea-core'] }
const payload = { signal: 'ticket.void_rate' as const, from: '2026-11-20', to: '2026-12-03', assignee_ref: 'user:acc1', due_date: '2026-12-10' }
const HYPOTHESIS_ID = 'ticket.void_rate:2026-11-20..2026-12-03'
const asRequester = (sub: string, role: 'manager' | 'officer' | 'accountant' = 'manager') => ({ sub, name: 'Lan', role, at: '2026-12-04T00:00:00.000Z' })
const ctx = (requestedBy: ReturnType<typeof asRequester> | null) => ({ requestedBy, proposalId: PROPOSAL })
const counts = (current: [number, number], baseline: [number, number]) => ({
  current: { numerator: current[0], denominator: current[1] }, baseline: { numerator: baseline[0], denominator: baseline[1] },
  drivers: [{ dimension: 'void_reason', value: 'Nhập nhầm', current: { numerator: current[0], denominator: current[1] }, baseline: { numerator: baseline[0], denominator: baseline[1] } }], evidenceIds: ['t1'],
})

// Today in Vietnam is 2026-12-05: the clock is fixed, so no test depends on the day it runs.
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-05T05:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] })
  jest.clearAllMocks()
  delete process.env.DXOS_DEMO_REALM
  voidRate.mockResolvedValue(counts([6, 50], [4, 100]))
  outOfBandRate.mockResolvedValue(counts([2, 8], [1, 9]))
  usersStrictWithRoles.mockResolvedValue([{ kind: 'user', ref: 'user:acc1', name: 'Kế toán Hoa', role: 'accountant' }])
  createForHypothesis.mockResolvedValue({ outcome: 'created', taskId: 'task-1' })
})

afterEach(() => jest.useRealTimers())

describe('staff.task.verify: what the kind is', () => {
  it('is low risk, a user-origin manager request, never automatic, private to its requester, web only', () => {
    expect(ACTION_CATALOG['staff.task.verify']).toBe(staffTaskVerifyAction)
    expect(staffTaskVerifyAction).toMatchObject({
      risk: 'low', origins: ['user'], starters: ['manager'], approverRoles: ['manager'], channels: ['web'], autonomy: 'never', requesterOnly: true,
    })
    expect(staffTaskVerifyAction.money).toBeUndefined()
    expect(staffTaskVerifyAction.foodSafety).toBeUndefined()
  })

  it('leaves staff.task.create exactly as it was: medium risk, a manager approves, agents only', () => {
    expect(staffTaskCreateAction).toMatchObject({ risk: 'medium', approverRoles: ['manager'], origins: ['agent'], autonomy: 'auto' })
  })

  it('is on no agent profile, and an agent-origin proposal is refused at creation with nothing stored', async () => {
    expect(AGENT_REGISTRY.flatMap((profile) => profile.allowedKinds)).not.toContain('staff.task.verify')
    for (const profile of AGENT_REGISTRY) expect(mayPropose(profile.agent, 'staff.task.verify')).toBe(false)
    const repo = { create: jest.fn(), createdSince: jest.fn() }
    const input = { htxCode: 'TC', kind: 'staff.task.verify', payload, reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) } }
    await expect(new CreateProposalUseCase(repo).execute({ ...input, agent: 'staff-tasks', origin: 'agent' })).rejects.toThrow(ValidationError)
    await expect(new CreateProposalUseCase(repo).execute({ ...input, agent: 'assistant', origin: 'agent' })).rejects.toThrow(ValidationError)
    expect(repo.create).not.toHaveBeenCalled()
  })

  it('is never eligible for the autopilot', () => {
    const candidate = { origin: 'user' as const, payload, evidence: { rows: [], sha256: evidenceDigest([]) }, policy: null }
    expect(autoEligibility(candidate, staffTaskVerifyAction as never, { unlockedKinds: ['staff.task.verify'] }).eligible).toBe(false)
  })

  it('carries no title, note or label: any key beyond the five is refused, and the subject is the hypothesis id', () => {
    for (const extra of [{ title_vi: 'x' }, { note_vi: 'x' }, { label: 'x' }, { void_reason: 'x' }, { master_name: 'x' }, { htx_code: 'OTHER' }]) {
      expect(staffTaskVerifyAction.payloadSchema.safeParse({ ...payload, ...extra }).success).toBe(false)
    }
    expect(staffTaskVerifyAction.payloadSchema.safeParse(payload).success).toBe(true)
    expect(staffTaskVerifyAction.subjects(payload)).toEqual([HYPOTHESIS_ID])
  })
})

describe('staff.task.verify: the policy (the real evaluator)', () => {
  const run = (definition: typeof staffTaskVerifyAction | typeof staffTaskCreateAction, over: { origin?: 'user' | 'agent'; requesterRole?: 'manager' | 'officer' | 'accountant' | null; deciderId?: string | null; stage?: 'create' | 'decide' } = {}) =>
    evaluateProposalPolicy(
      {
        stage: over.stage ?? 'decide', definition: definition as never, payload, origin: over.origin ?? 'user', risk: definition.risk,
        requesterRole: over.requesterRole === undefined ? 'manager' : over.requesterRole, requestedBy: 'u1', deciderId: over.deciderId === undefined ? 'u1' : over.deciderId, actor: me,
      },
      { check: jest.fn() }
    )

  it('lets the manager who asked confirm it', async () => {
    const result = await run(staffTaskVerifyAction)
    expect(result.verdicts.filter((v) => v.outcome === 'block')).toEqual([])
    expect(result.verdicts).toContainEqual(expect.objectContaining({ rule: 'self_approval', outcome: 'allow' }))
  })

  it.each(['officer', 'accountant', 'farmer', null] as const)('refuses %s as the sender at creation (rbac): only a manager starts it', async (role) => {
    const result = await run(staffTaskVerifyAction, { stage: 'create', requesterRole: role as never, deciderId: null })
    expect(result.verdicts).toContainEqual(expect.objectContaining({ rule: 'rbac', outcome: 'block' }))
  })

  it('still does NOT let the sender approve their own staff.task.create draft', async () => {
    expect((await run(staffTaskCreateAction)).verdicts).toContainEqual(expect.objectContaining({ rule: 'self_approval', outcome: 'block' }))
  })
})

describe('staff.task.verify: execute is the fence', () => {
  it('writes the task with the server text when the requester is the manager who approves', async () => {
    const result = await staffTaskVerifyAction.execute(payload, me, ctx(asRequester('u1')))
    expect(result).toEqual({ task_id: 'task-1', source_kind: 'anomaly.verify', created: true })
    expect(createForHypothesis).toHaveBeenCalledWith({
      htxCode: 'TC', userId: 'u1', hypothesisId: HYPOTHESIS_ID, proposalId: PROPOSAL,
      titleVi: 'Đối chiếu 6 phiếu hủy với sổ cân tay và xác nhận thao tác người cân (20/11/2026 - 03/12/2026)',
      doneWhenVi: doneWhenOf('ticket.void_rate'), dueDate: '2026-12-10', assigneeId: 'acc1', assigneeName: 'Kế toán Hoa', dataStatus: 'real',
    })
    expect(usersStrictWithRoles).toHaveBeenCalledWith('TC', ['accountant'])
  })

  it('takes the owner role of the signal: an officer for the out-of-band signal, and the synthetic label on a demo installation', async () => {
    process.env.DXOS_DEMO_REALM = '1'
    usersStrictWithRoles.mockResolvedValue([{ kind: 'user', ref: 'user:off1', name: 'Cán bộ Minh', role: 'officer' }])
    await staffTaskVerifyAction.execute({ ...payload, signal: 'batch.out_of_band_rate', assignee_ref: 'user:off1' }, me, ctx(asRequester('u1')))
    expect(usersStrictWithRoles).toHaveBeenCalledWith('TC', ['officer'])
    expect(createForHypothesis).toHaveBeenCalledWith(expect.objectContaining({ hypothesisId: 'batch.out_of_band_rate:2026-11-20..2026-12-03', dataStatus: 'synthetic', assigneeId: 'off1' }))
  })

  it.each([
    ['no requester (an agent proposal, or no stored role)', ctx(null), me],
    ['another person approves', ctx(asRequester('u1')), { ...me, userId: 'u2' }],
    ['the requester used another role', ctx(asRequester('u1', 'officer')), me],
    ['an officer approves', ctx(asRequester('u1', 'officer')), { ...me, role: 'officer' as const }],
    ['an accountant approves', ctx(asRequester('u1', 'accountant')), { ...me, role: 'accountant' as const }],
  ])('refuses and writes nothing: %s', async (_name, context, approver) => {
    await expect(staffTaskVerifyAction.execute(payload, approver, context)).rejects.toThrow(new DomainError(REQUESTER_ONLY_MESSAGE))
    expect(createForHypothesis).not.toHaveBeenCalled()
    expect(voidRate).not.toHaveBeenCalled()
  })

  it.each([
    ['a roster person', 'E1'],
    ['someone who does not hold the owner role', 'user:other'],
  ])('refuses %s as the assignee and writes nothing', async (_name, ref) => {
    await expect(staffTaskVerifyAction.execute({ ...payload, assignee_ref: ref }, me, ctx(asRequester('u1')))).rejects.toThrow(new DomainError(ASSIGNEE_ROLE_MESSAGE))
    expect(createForHypothesis).not.toHaveBeenCalled()
  })

  it.each([
    ['the sample went below the minimum between the request and the confirmation', () => voidRate.mockResolvedValue(counts([6, 19], [4, 100]))],
    ['no row is left to verify', () => voidRate.mockResolvedValue(counts([0, 50], [4, 100]))],
  ])('recomputes the hypothesis and refuses when %s', async (_name, arrange) => {
    arrange()
    await expect(staffTaskVerifyAction.execute(payload, me, ctx(asRequester('u1')))).rejects.toThrow(new DomainError(THIN_EVIDENCE_MESSAGE))
    expect(createForHypothesis).not.toHaveBeenCalled()
  })

  it.each([
    ['a window ending today', { to: '2026-12-05' }],
    ['a window of 93 days', { from: '2026-09-02', to: '2026-12-03' }],
    ['a window upside down', { from: '2026-12-03', to: '2026-11-20' }],
  ])('re-checks the window itself: %s writes nothing', async (_name, over) => {
    await expect(staffTaskVerifyAction.execute({ ...payload, ...over }, me, ctx(asRequester('u1')))).rejects.toThrow(ValidationError)
    expect(createForHypothesis).not.toHaveBeenCalled()
    expect(voidRate).not.toHaveBeenCalled()
  })

  it.each([['yesterday (Vietnam)', '2026-12-04'], ['61 days ahead', '2027-02-04']])('re-checks the due day itself: %s writes nothing', async (_name, due_date) => {
    await expect(staffTaskVerifyAction.execute({ ...payload, due_date }, me, ctx(asRequester('u1')))).rejects.toThrow(ValidationError)
    expect(createForHypothesis).not.toHaveBeenCalled()
  })

  it('refuses a cooperative without the tea pack, with no query', async () => {
    await expect(staffTaskVerifyAction.execute(payload, { ...me, enabledPacks: ['other-pack'] }, ctx(asRequester('u1')))).rejects.toThrow(new DomainError(THIN_EVIDENCE_MESSAGE))
    expect(voidRate).not.toHaveBeenCalled()
  })

  it('reads the hypothesis of the approver\'s own cooperative profile', async () => {
    await staffTaskVerifyAction.execute(payload, me, ctx(asRequester('u1')))
    expect(voidRate).toHaveBeenCalledWith('h1', { from: '2026-11-20', to: '2026-12-03' }, { from: '2026-11-06', to: '2026-11-19' })
  })

  it('says the task existed already when the repository swallowed the insert', async () => {
    createForHypothesis.mockResolvedValue({ outcome: 'exists', taskId: 'task-9' })
    expect(await staffTaskVerifyAction.execute(payload, me, ctx(asRequester('u1')))).toMatchObject({ task_id: 'task-9', created: false })
  })
})

describe('staff.task.verify through the real decide use case', () => {
  const base: Proposal = {
    id: PROPOSAL, htxCode: 'TC', runId: null, agent: 'assistant', kind: 'staff.task.verify', payload, reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) },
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

  it('the manager who asked decides it and the task is written', async () => {
    const { outcome } = decide(base, me)
    expect(await outcome).toMatchObject({ outcome: 'executed', result: { task_id: 'task-1' } })
    expect(createForHypothesis).toHaveBeenCalledTimes(1)
  })

  it('another manager gets the unknown-id answer: nothing is claimed or written', async () => {
    const { repo, outcome } = decide(base, { ...me, userId: 'u2' })
    await expect(outcome).rejects.toThrow(NotFoundError)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(createForHypothesis).not.toHaveBeenCalled()
  })

  it('an accountant and an officer cannot decide it', async () => {
    // An accountant never learns the kind exists (404); an officer is told it may not decide it (403).
    for (const [role, error] of [['accountant', NotFoundError], ['officer', ForbiddenError]] as const) {
      const { repo, outcome } = decide(base, { ...me, role })
      await expect(outcome).rejects.toThrow(error)
      expect(repo.claim).not.toHaveBeenCalled()
    }
    expect(createForHypothesis).not.toHaveBeenCalled()
  })

  it('an autopilot decision is refused before anything runs', async () => {
    const repo = { findById: jest.fn(async () => base), claim: jest.fn(), markRejected: jest.fn(), markStale: jest.fn(), markExpired: jest.fn(), markExecuted: jest.fn(), markFailed: jest.fn(), markBookkeepingPending: jest.fn() }
    const outcome = await new DecideProposalUseCase(repo as never).execute({ proposalId: PROPOSAL, tenant: me, userName: 'x', decision: 'approve', channel: 'autopilot' })
    expect(outcome.outcome).toBe('policy_blocked')
    expect(repo.claim).not.toHaveBeenCalled()
    expect(createForHypothesis).not.toHaveBeenCalled()
  })
})

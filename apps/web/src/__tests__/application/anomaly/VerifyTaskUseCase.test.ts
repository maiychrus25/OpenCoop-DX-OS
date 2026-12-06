/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { VerifyTaskUseCase, verifyTaskBodySchema } from '@/application/anomaly/VerifyTaskUseCase'
import type { VerifyActionRow } from '@/infrastructure/db/anomaly/PostgresVerifyTaskRepository'
import { buildHypothesis } from '@/domain/anomaly/drilldown'
import { isDueDayAllowed } from '@/domain/anomaly/verify-task'
import { ConflictError, UnprocessableError, ValidationError } from '@/domain/errors'
import type { Tenant } from '@/lib/api/tenant'

// Today in Vietnam is 2026-12-05 (the clock is fixed, so no test depends on the day it runs).
const NOW = new Date('2026-12-05T05:00:00Z')
const tenant: Tenant = { userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'h1', userName: 'Lan' }
const input = { signal: 'ticket.void_rate' as const, from: '2026-11-20', to: '2026-12-03', assignee_ref: 'user:acc1', due_date: '2026-12-10' }
const HYPOTHESIS_ID = 'ticket.void_rate:2026-11-20..2026-12-03'
const hypothesisOf = (numerator: number, denominator: number) =>
  buildHypothesis({
    signal: 'ticket.void_rate', htxProfileId: 'h1', window: { from: '2026-11-20', to: '2026-12-03' }, dataStatus: 'real',
    current: { numerator, denominator }, baseline: { numerator: 4, denominator: 100 }, drivers: [], evidence: { table: 'app_tea.fresh_leaf_tickets', ids: [] },
  })
const row = (over: Partial<VerifyActionRow> = {}): VerifyActionRow => ({ proposalId: 'prop-1', proposalStatus: 'executed', proposalExpiresAt: new Date('2026-12-05T06:00:00Z'), task: { id: 'task-1', status: 'open', assigneeName: 'Hoa' }, ...over })

function setup(reads: (VerifyActionRow | null)[] = [null, row()]) {
  const queue = [...reads]
  const deps = {
    hypothesis: jest.fn(async () => hypothesisOf(6, 50) as ReturnType<typeof hypothesisOf>),
    holdsRole: jest.fn(async () => true),
    actions: { find: jest.fn(async () => (queue.length > 1 ? queue.shift()! : queue[0])) },
    create: { execute: jest.fn(async (_input: unknown) => ({ id: 'prop-1' }) as { id: string } | null) },
    decide: { execute: jest.fn(async (_input: unknown) => ({ outcome: 'executed', result: { task_id: 'task-1', created: true } }) as never) },
    sleep: jest.fn(async () => undefined),
  }
  return { deps, useCase: new VerifyTaskUseCase(deps as never) }
}

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }))
afterEach(() => jest.useRealTimers())

describe('verifyTaskBodySchema', () => {
  it('accepts exactly the five fields', () => {
    expect(verifyTaskBodySchema.safeParse(input).success).toBe(true)
  })

  it.each([
    ['a title', { title_vi: 'x' }],
    ['a note', { note_vi: 'x' }],
    ['a label', { label: 'x' }],
    ['a cooperative', { htx_code: 'OTHER' }],
    ['a data status', { data_status: 'real' }],
  ])('refuses a body that carries %s', (_name, extra) => {
    expect(verifyTaskBodySchema.safeParse({ ...input, ...extra }).success).toBe(false)
  })

  it.each([
    ['an unknown signal', { signal: 'leaf.net_kg' }],
    ['a roster person as assignee', { assignee_ref: 'E1' }],
    ['an assignee with spaces', { assignee_ref: 'user:a b' }],
    ['a date that is not a day', { due_date: '2026-02-31' }],
    ['a date in another shape', { due_date: '10/12/2026' }],
    ['yesterday (Vietnam)', { due_date: '2026-12-04' }],
    ['61 days ahead', { due_date: '2027-02-04' }],
  ])('refuses %s', (_name, over) => {
    expect(verifyTaskBodySchema.safeParse({ ...input, ...over }).success).toBe(false)
  })

  it('takes today and the 60th day ahead (Vietnam)', () => {
    expect(verifyTaskBodySchema.safeParse({ ...input, due_date: '2026-12-05' }).success).toBe(true)
    expect(verifyTaskBodySchema.safeParse({ ...input, due_date: '2027-02-03' }).success).toBe(true)
  })

  it('judges the due day by the Vietnam day: 17:00 UTC is already tomorrow there', () => {
    jest.setSystemTime(new Date('2026-12-05T17:00:00Z'))
    expect(verifyTaskBodySchema.safeParse({ ...input, due_date: '2026-12-05' }).success).toBe(false)
    expect(verifyTaskBodySchema.safeParse({ ...input, due_date: '2026-12-06' }).success).toBe(true)
    jest.setSystemTime(new Date('2026-12-05T16:59:00Z'))
    expect(verifyTaskBodySchema.safeParse({ ...input, due_date: '2026-12-05' }).success).toBe(true)
  })

  it('isDueDayAllowed counts days, not hours', () => {
    expect(isDueDayAllowed('2026-12-05', '2026-12-05')).toBe(true)
    expect(isDueDayAllowed('2026-12-04', '2026-12-05')).toBe(false)
    expect(isDueDayAllowed('2027-02-03', '2026-12-05')).toBe(true)
    expect(isDueDayAllowed('2027-02-04', '2026-12-05')).toBe(false)
  })
})

describe('VerifyTaskUseCase', () => {
  it.each([
    ['below the minimum sample', hypothesisOf(6, 19)],
    ['no row to verify', hypothesisOf(0, 50)],
    ['not a tea cooperative', { state: 'not_applicable', kpi_id: 'ticket.void_rate' }],
  ])('422 when the evidence is thin (%s): no proposal, nothing written', async (_name, hypothesis) => {
    const { deps, useCase } = setup()
    deps.hypothesis.mockResolvedValue(hypothesis as never)
    await expect(useCase.execute(tenant, input)).rejects.toThrow(UnprocessableError)
    expect(deps.create.execute).not.toHaveBeenCalled()
    expect(deps.decide.execute).not.toHaveBeenCalled()
  })

  it('rejects a window that is not whole past days, as the read does', async () => {
    const { deps, useCase } = setup()
    await expect(useCase.execute(tenant, { ...input, to: '2026-12-05' })).rejects.toThrow(ValidationError)
    expect(deps.hypothesis).not.toHaveBeenCalled()
  })

  it('422 when the assignee does not hold the owner role of the action; no proposal', async () => {
    const { deps, useCase } = setup([null])
    deps.holdsRole.mockResolvedValue(false)
    await expect(useCase.execute(tenant, input)).rejects.toMatchObject({ code: 'ANOMALY_ASSIGNEE_ROLE' })
    expect(deps.holdsRole).toHaveBeenCalledWith('TC', 'user:acc1', 'accountant')
    expect(deps.create.execute).not.toHaveBeenCalled()
  })

  it('makes a user-origin proposal for the asking manager, confirms it as the same person, and answers created', async () => {
    const { deps, useCase } = setup()
    const answer = await useCase.execute(tenant, input)
    expect(answer).toEqual({ created: true, hypothesisId: HYPOTHESIS_ID, proposal: { id: 'prop-1', status: 'executed' }, task: { id: 'task-1', status: 'open' } })
    const made = deps.create.execute.mock.calls[0][0] as unknown as Record<string, unknown>
    // Never counted in an AI acceptance rate: the origin is the person's.
    expect(made).toMatchObject({ kind: 'staff.task.verify', origin: 'user', requestedBy: 'u1', requesterRole: 'manager', htxCode: 'TC' })
    // The proposal carries the five keys and no text: no title, no note, no label.
    expect(made.payload).toEqual({ signal: 'ticket.void_rate', from: '2026-11-20', to: '2026-12-03', assignee_ref: 'user:acc1', due_date: '2026-12-10' })
    expect(deps.decide.execute).toHaveBeenCalledWith(expect.objectContaining({ proposalId: 'prop-1', tenant, decision: 'approve', channel: 'web' }))
  })

  it('answers the existing task on a repeat and writes nothing (200-style)', async () => {
    const { deps, useCase } = setup([row()])
    const answer = await useCase.execute(tenant, input)
    expect(answer).toMatchObject({ created: false, task: { id: 'task-1' } })
    expect(deps.create.execute).not.toHaveBeenCalled()
    expect(deps.decide.execute).not.toHaveBeenCalled()
    expect(deps.actions.find).toHaveBeenCalledWith('TC', HYPOTHESIS_ID)
  })

  it('a request that finds a waiting proposal without a task waits for the winner and names its task, with no second proposal', async () => {
    const waiting = row({ proposalStatus: 'proposed', task: null })
    const { deps, useCase } = setup([waiting, waiting, row()])
    expect(await useCase.execute(tenant, input)).toMatchObject({ created: false, task: { id: 'task-1' } })
    expect(deps.create.execute).not.toHaveBeenCalled()
    expect(deps.decide.execute).not.toHaveBeenCalled()
    expect(deps.sleep).toHaveBeenCalledTimes(2)
  })

  it('answers a proposal still waiting as the existing one, without a second proposal', async () => {
    const { deps, useCase } = setup([row({ proposalStatus: 'proposed', task: null })])
    expect(await useCase.execute(tenant, input)).toMatchObject({ created: false, proposal: { status: 'proposed' }, task: null })
    expect(deps.create.execute).not.toHaveBeenCalled()
    // A leftover row is waited for as long as a race, then answered as it stands: no 409, no second proposal.
    expect(deps.sleep).toHaveBeenCalledTimes(10)
  })

  it('a proposed row is waiting until its expiry and not a moment longer (fixed clock on each side)', async () => {
    const stuck = (expires: string) => row({ proposalStatus: 'proposed', proposalExpiresAt: new Date(expires), task: null })
    const before = setup([stuck('2026-12-05T05:00:00.001Z')])
    expect(await before.useCase.execute(tenant, input)).toMatchObject({ created: false, task: null })
    expect(before.deps.create.execute).not.toHaveBeenCalled()
    expect(before.deps.sleep).toHaveBeenCalledTimes(10)
    // At the expiry instant and after it the row waits for nothing: the request goes on to create, which expires it, and makes the task.
    for (const at of ['2026-12-05T05:00:00.000Z', '2026-12-05T04:00:00Z']) {
      const after = setup([stuck(at), row()])
      expect(await after.useCase.execute(tenant, input)).toMatchObject({ created: true, task: { id: 'task-1' } })
      expect(after.deps.create.execute).toHaveBeenCalledTimes(1)
    }
  })

  it('a rejected earlier proposal with no task does not block a new try', async () => {
    const { deps, useCase } = setup([row({ proposalStatus: 'rejected', task: null }), row()])
    expect(await useCase.execute(tenant, input)).toMatchObject({ created: true })
    expect(deps.create.execute).toHaveBeenCalledTimes(1)
  })

  it('answers created false when the decision found the task already there', async () => {
    const { deps, useCase } = setup()
    deps.decide.execute.mockResolvedValue({ outcome: 'executed', result: { task_id: 'task-1', created: false } } as never)
    expect((await useCase.execute(tenant, input)).created).toBe(false)
  })

  it('the loser of a race (proposal already in flight) waits and answers with the same task', async () => {
    const { deps, useCase } = setup([null, null, null, row()])
    deps.create.execute.mockResolvedValue(null)
    expect(await useCase.execute(tenant, input)).toMatchObject({ created: false, task: { id: 'task-1' } })
    expect(deps.decide.execute).not.toHaveBeenCalled()
    expect(deps.sleep).toHaveBeenCalled()
  })

  it('a race that never finishes is a 409, not a hang or a 500', async () => {
    const { deps, useCase } = setup([null])
    deps.create.execute.mockResolvedValue(null)
    await expect(useCase.execute(tenant, input)).rejects.toThrow(ConflictError)
    expect(deps.sleep).toHaveBeenCalledTimes(10)
  })

  it('withdraws its proposal and answers 422 when the confirmation failed and no task exists', async () => {
    const { deps, useCase } = setup([null])
    deps.decide.execute.mockResolvedValueOnce({ outcome: 'failed', error: 'Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này.' } as never)
    await expect(useCase.execute(tenant, input)).rejects.toMatchObject({ code: 'ANOMALY_VERIFY_REFUSED' })
    expect(deps.decide.execute).toHaveBeenCalledTimes(1)
  })

  it('withdraws its proposal when the decision throws, and rethrows', async () => {
    const { deps, useCase } = setup([null])
    deps.decide.execute.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ outcome: 'rejected' } as never)
    await expect(useCase.execute(tenant, input)).rejects.toThrow('boom')
    expect(deps.decide.execute).toHaveBeenLastCalledWith(expect.objectContaining({ proposalId: 'prop-1', decision: 'reject' }))
  })
})

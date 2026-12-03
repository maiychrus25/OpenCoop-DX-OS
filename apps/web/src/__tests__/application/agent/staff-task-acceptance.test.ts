// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { StaffTaskService } from '@/application/agent/staff/StaffTaskService'
import { ConflictError, ForbiddenError, NotFoundError, PolicyCheckUnavailableError } from '@/domain/errors'
import type { StaffTask } from '@/domain/agent/ports/StaffTaskRepository'

const SUBMITTED = new Date('2026-12-04T03:00:00Z')
// A pilot S7 task of the accountant `a1`, started and submitted.
const task = (o: Partial<StaffTask> = {}): StaffTask => ({
  id: 't1', titleVi: 'Đối chiếu kỳ nháp', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'a1', assigneeName: 'Kế toán',
  status: 'in_progress', sourceKind: 'pilot.S7', sourceSessionId: null, createdAt: new Date('2026-12-02T01:00:00Z'), doneAt: null,
  stepCode: 'S7', subjectKind: 'settlement_period', subjectId: 'per1', needsAcceptance: true, submittedAt: SUBMITTED, outcomeVi: 'Khớp sổ giấy', goalKey: null, dataStatus: null, ...o,
})
const accountant = { userId: 'a1', role: 'accountant' as const, htxCode: 'TC' }
const manager = { userId: 'm1', role: 'manager' as const, htxCode: 'TC' }
const officer = { userId: 'o1', role: 'officer' as const, htxCode: 'TC' }

/** `acceptors`: who the resolver says may accept now (the accountable person of the step, or the managers when degraded). */
function build(acceptors: string[] = ['m1', 'm2'], degraded = true) {
  const repo = {
    list: jest.fn().mockResolvedValue([]), find: jest.fn(), transition: jest.fn(), reassign: jest.fn(),
    submit: jest.fn(), accept: jest.fn(), reject: jest.fn(),
  }
  const directory = { usersStrict: jest.fn().mockResolvedValue([]), usersStrictWithRoles: jest.fn().mockResolvedValue([]) }
  const resolver = { resolve: jest.fn().mockResolvedValue({ userIds: acceptors, degraded }) }
  return { repo, directory, resolver, service: new StaffTaskService(repo as never, directory as never, resolver as never) }
}

describe('a plain done on a task that needs acceptance', () => {
  test.each([
    ['the assignee', accountant],
    ['a manager', manager],
  ])('is 403 ACCEPTANCE_REQUIRED for %s and writes nothing', async (_who, viewer) => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task())
    await expect(service.act(viewer, 't1', 'done')).rejects.toMatchObject({ code: 'ACCEPTANCE_REQUIRED', name: 'ForbiddenError' })
    expect(repo.transition).not.toHaveBeenCalled()
  })

  test('an ordinary task is still finished by its assignee, and an already done task keeps the 409 of the repository', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task({ needsAcceptance: false, stepCode: null, submittedAt: null }))
    repo.transition.mockResolvedValue(task({ status: 'done', needsAcceptance: false }))
    await service.act(accountant, 't1', 'done')
    expect(repo.transition).toHaveBeenCalledWith('TC', 't1', 'done', 'user:a1', 'a1')
    repo.find.mockResolvedValue(task({ status: 'done' }))
    repo.transition.mockRejectedValue(new ConflictError('STAFF_TASK_TRANSITION', 'x'))
    await expect(service.act(accountant, 't1', 'done')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
  })

  test('an accountant starts their own task but not another person one', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValueOnce(task({ status: 'open', submittedAt: null })).mockResolvedValueOnce(task({ assigneeRef: 'a9' }))
    repo.transition.mockResolvedValue(task({ submittedAt: null }))
    await service.act(accountant, 't1', 'start')
    expect(repo.transition).toHaveBeenCalledWith('TC', 't1', 'in_progress', 'user:a1', 'a1')
    await expect(service.act(accountant, 't1', 'start')).rejects.toBeInstanceOf(ForbiddenError)
  })
})

describe('submit', () => {
  test('the assignee submits with an outcome; the repository gets the owner in the UPDATE', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task({ submittedAt: null }))
    repo.submit.mockResolvedValue(task())
    const view = await service.submit(accountant, 't1', 'Khớp sổ giấy')
    expect(repo.submit).toHaveBeenCalledWith('TC', 't1', 'a1', 'Khớp sổ giấy', 'user:a1')
    expect(view).toMatchObject({ awaiting_acceptance: true, submitted_at: SUBMITTED.toISOString(), outcome_vi: 'Khớp sổ giấy', step_code: 'S7' })
  })

  test.each([
    ['a manager who is not the assignee', manager],
    ['an officer', officer],
  ])('is 403 for %s', async (_who, viewer) => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task({ submittedAt: null }))
    await expect(service.submit(viewer, 't1', 'Khớp')).rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.submit).not.toHaveBeenCalled()
  })

  test.each([undefined, '', '   '])('a submission without a result (%p) is 422 OUTCOME_REQUIRED and writes nothing', async (outcome) => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task({ submittedAt: null }))
    await expect(service.submit(accountant, 't1', outcome)).rejects.toMatchObject({ code: 'OUTCOME_REQUIRED', name: 'UnprocessableError' })
    expect(repo.submit).not.toHaveBeenCalled()
  })

  test('a task of another cooperative is 404, a task that needs no acceptance is 409', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValueOnce(null).mockResolvedValueOnce(task({ needsAcceptance: false, stepCode: null }))
    await expect(service.submit(accountant, 't1', 'Khớp')).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.submit(accountant, 't1', 'Khớp')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    expect(repo.submit).not.toHaveBeenCalled()
  })
})

describe('accept and reject', () => {
  test('the accountable manager accepts; the repository is not told anything about exceptions', async () => {
    const { repo, resolver, service } = build(['m1'], false)
    repo.find.mockResolvedValue(task())
    repo.accept.mockResolvedValue(task({ status: 'done', doneAt: SUBMITTED }))
    const view = await service.accept(manager, 't1')
    expect(resolver.resolve).toHaveBeenCalledWith('TC', 'S7')
    expect(repo.accept).toHaveBeenCalledWith('TC', 't1', 'm1')
    expect(view).toMatchObject({ status: 'done', done_at: SUBMITTED.toISOString(), awaiting_acceptance: false })
  })

  test.each([
    ['an officer', officer],
    ['an accountant', accountant],
  ])('%s can neither accept nor reject (403) and nothing is read', async (_who, viewer) => {
    const { repo, service } = build()
    await expect(service.accept(viewer, 't1')).rejects.toBeInstanceOf(ForbiddenError)
    await expect(service.reject(viewer, 't1', 'sai')).rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.find).not.toHaveBeenCalled()
    expect(repo.accept).not.toHaveBeenCalled()
    expect(repo.reject).not.toHaveBeenCalled()
  })

  test('a task of another cooperative is 404', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(null)
    await expect(service.accept(manager, 't1')).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.reject(manager, 't1', 'sai')).rejects.toBeInstanceOf(NotFoundError)
    expect(repo.find).toHaveBeenCalledWith('TC', 't1')
  })

  test.each([
    ['not submitted', { submittedAt: null }],
    ['not started', { status: 'open' as const, submittedAt: null }],
    ['already done', { status: 'done' as const }],
    ['not a task that needs acceptance', { needsAcceptance: false }],
  ])('a task that is %s is 409', async (_why, patch) => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task(patch))
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    await expect(service.reject(manager, 't1', 'sai')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    expect(repo.accept).not.toHaveBeenCalled()
    expect(repo.reject).not.toHaveBeenCalled()
  })

  test('a manager who is not the accountable person for the step is 403 NOT_ACCEPTOR and the task is unchanged', async () => {
    const { repo, service } = build(['m2'], false)
    repo.find.mockResolvedValue(task())
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'NOT_ACCEPTOR', name: 'ForbiddenError' })
    await expect(service.reject(manager, 't1', 'sai')).rejects.toMatchObject({ code: 'NOT_ACCEPTOR' })
    expect(repo.accept).not.toHaveBeenCalled()
    expect(repo.reject).not.toHaveBeenCalled()
  })

  test('nobody accepts their own work: a manager submitter is 403 SELF_ACCEPTANCE_FORBIDDEN even when A resolves to them, and even as the only manager', async () => {
    const { repo, service } = build(['m1'], true)
    repo.find.mockResolvedValue(task({ assigneeRef: 'm1' }))
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'SELF_ACCEPTANCE_FORBIDDEN', name: 'ForbiddenError' })
    await expect(service.reject(manager, 't1', 'sai')).rejects.toMatchObject({ code: 'SELF_ACCEPTANCE_FORBIDDEN' })
    expect(repo.accept).not.toHaveBeenCalled()
    expect(repo.reject).not.toHaveBeenCalled()
  })

  test('A resolves to the submitter: another manager is 403 too, the task is unchanged and it shows as having no acceptor', async () => {
    const { repo, resolver, service } = build(['m1'], false) // A = m1, who submitted it
    repo.find.mockResolvedValue(task({ assigneeRef: 'm1' }))
    await expect(service.accept({ ...manager, userId: 'm2' }, 't1')).rejects.toMatchObject({ code: 'NOT_ACCEPTOR' })
    expect(repo.accept).not.toHaveBeenCalled()
    repo.list.mockResolvedValue([task({ assigneeRef: 'm1' })])
    const [view] = await service.list({ ...manager, userId: 'm2' }, 'all', ['in_progress'])
    expect(view).toMatchObject({ awaiting_acceptance: true, no_acceptor: true, status: 'in_progress' })
    expect(resolver.resolve).toHaveBeenCalled()
    expect(await service.list({ ...manager, userId: 'm2' }, 'accept', [])).toEqual([])
  })

  test('with the directory down the answer is a 503, never a yes', async () => {
    const { repo, resolver, service } = build()
    repo.find.mockResolvedValue(task())
    resolver.resolve.mockRejectedValue(new PolicyCheckUnavailableError())
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'POLICY_CHECK_UNAVAILABLE' })
    expect(repo.accept).not.toHaveBeenCalled()
    // the cooperative list still answers, with the flag unknown
    repo.list.mockResolvedValue([task()])
    expect((await service.list(manager, 'all', ['in_progress']))[0].no_acceptor).toBeNull()
  })

  test('reject keeps the task in progress and passes the reason on', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task())
    repo.reject.mockResolvedValue(task({ submittedAt: null }))
    const view = await service.reject(manager, 't1', 'Số kg chưa khớp')
    expect(repo.reject).toHaveBeenCalledWith('TC', 't1', 'm1', 'Số kg chưa khớp')
    expect(view).toMatchObject({ status: 'in_progress', submitted_at: null, awaiting_acceptance: false })
  })
})

describe('list', () => {
  test('scope accept is for managers and shows only the waiting tasks the viewer may accept and did not submit', async () => {
    const { repo, resolver, service } = build()
    await expect(service.list(officer, 'accept', ['open'])).rejects.toBeInstanceOf(ForbiddenError)
    await expect(service.list(accountant, 'accept', ['open'])).rejects.toBeInstanceOf(ForbiddenError)
    repo.list.mockResolvedValue([task({ id: 'a' }), task({ id: 'b', stepCode: 'S8' }), task({ id: 'c', assigneeRef: 'm1' })])
    resolver.resolve.mockImplementation(async (_htx: string, step: string | null) => ({ userIds: step === 'S8' ? ['m2'] : ['m1'], degraded: false }))
    const out = await service.list(manager, 'accept', ['open'])
    expect(repo.list).toHaveBeenLastCalledWith('TC', { statuses: ['in_progress'], awaitingAcceptance: true })
    expect(out.map((t) => t.id)).toEqual(['a']) // b: another accountable person, c: the viewer's own
    expect(out[0].no_acceptor).toBe(false)
  })

  test('an accountant lists their own tasks, not the cooperative', async () => {
    const { repo, service } = build()
    await service.list(accountant, 'mine', ['open', 'in_progress'])
    expect(repo.list).toHaveBeenCalledWith('TC', { assigneeUserId: 'a1', statuses: ['open', 'in_progress'] })
    await expect(service.list(accountant, 'all', ['open'])).rejects.toBeInstanceOf(ForbiddenError)
  })

  test('the view carries the 5 RÕ fields, the standard of the step and the settlement link for the viewer role', async () => {
    const { repo, service } = build()
    repo.list.mockResolvedValue([task({ sourceSessionId: 's1' }), task({ id: 't2', stepCode: null, subjectKind: null, subjectId: null, needsAcceptance: false, submittedAt: null, sourceSessionId: null })])
    const [pilot, plain] = await service.list(accountant, 'mine', ['in_progress'])
    expect(pilot).toMatchObject({
      step_code: 'S7', step_title_vi: 'Đối chiếu nháp với sổ giấy', standard_vi: expect.stringContaining('khớp sổ'), subject_kind: 'settlement_period', subject_id: 'per1',
      subject_href: '/accountant/settlements/per1', needs_acceptance: true, goal_key: null, conversation_href: null, data_status: null, no_acceptor: null,
    })
    expect(plain).toMatchObject({ step_code: null, standard_vi: null, subject_href: null, needs_acceptance: false, awaiting_acceptance: false, submitted_at: null })
    expect((await service.list(manager, 'all', ['in_progress']))[0].subject_href).toBe('/manager/settlements/per1')
  })

  test('the view says whether the content is real, synthetic or without enough evidence, and null when the task does not say', async () => {
    const { repo, service } = build()
    repo.list.mockResolvedValue([task({ dataStatus: 'synthetic' }), task({ id: 't2', dataStatus: 'insufficient_evidence' }), task({ id: 't3' })])
    expect((await service.list(accountant, 'mine', ['in_progress'])).map((t) => t.data_status)).toEqual(['synthetic', 'insufficient_evidence', null])
  })
})


describe('reassign and the roles of a step (C1, I3)', () => {
  const s7 = (o: Partial<StaffTask> = {}) => task({ assigneeRef: 'a1', submittedAt: null, ...o })
  const withRoles = (users: { id: string; role: string }[]) => {
    const b = build()
    b.directory.usersStrictWithRoles = jest.fn().mockResolvedValue(users.map((u) => ({ kind: 'user', ref: `user:${u.id}`, name: u.id, role: u.role })))
    return b
  }

  test('an S7 task goes to another accountant: the directory is asked for the role of the step only', async () => {
    const b = withRoles([{ id: 'a2', role: 'accountant' }])
    b.repo.find.mockResolvedValue(s7())
    b.repo.reassign.mockResolvedValue(s7({ assigneeRef: 'a2' }))
    await b.service.reassign(manager, 't1', 'user:a2')
    expect(b.directory.usersStrictWithRoles).toHaveBeenCalledWith('TC', ['accountant'])
    expect(b.directory.usersStrict).not.toHaveBeenCalled()
    expect(b.repo.reassign).toHaveBeenCalledWith('TC', 't1', { kind: 'user', ref: 'a2', name: 'a2' }, 'user:m1')
  })

  test('an S7 task cannot go to a manager or an officer, not even the viewer: 422 and nothing changes', async () => {
    const b = withRoles([{ id: 'a2', role: 'accountant' }]) // m1, m2 and o1 are not in the accountant list
    b.repo.find.mockResolvedValue(s7())
    for (const ref of ['user:m1', 'user:m2', 'user:o1']) {
      await expect(b.service.reassign(manager, 't1', ref)).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
    }
    expect(b.repo.reassign).not.toHaveBeenCalled()
  })

  test('the assignee list of a step task is the role of the step; without a task it is the usual list', async () => {
    const b = withRoles([{ id: 'a2', role: 'accountant' }])
    b.repo.find.mockResolvedValue(s7())
    expect(await b.service.assignees(manager, 't1')).toEqual([{ ref: 'user:a2', name: 'a2', role: 'accountant' }])
    await b.service.assignees(manager)
    expect(b.directory.usersStrict).toHaveBeenCalledTimes(1)
    b.repo.find.mockResolvedValue(null)
    await expect(b.service.assignees(manager, 'other')).rejects.toBeInstanceOf(NotFoundError)
    await expect(b.service.assignees(officer, 't1')).rejects.toBeInstanceOf(ForbiddenError)
  })

  test('an ordinary task still goes to officers and managers through the usual directory', async () => {
    const b = build()
    b.directory.usersStrict.mockResolvedValue([{ kind: 'user', ref: 'user:o1', name: 'o1', role: 'officer' }])
    b.repo.find.mockResolvedValue(task({ stepCode: null, needsAcceptance: false, submittedAt: null }))
    b.repo.reassign.mockResolvedValue(task({ assigneeRef: 'o1' }))
    await b.service.reassign(manager, 't1', 'user:o1')
    expect(b.directory.usersStrict).toHaveBeenCalledWith('TC')
  })
})

describe('the degraded state is visible, and A is resolved once per step (I4a, M3)', () => {
  test('scope all marks a waiting task with acceptance_degraded and resolves once per step code', async () => {
    const { repo, resolver, service } = build(['m1', 'm2'], true)
    repo.list.mockResolvedValue([task({ id: 'a' }), task({ id: 'b' }), task({ id: 'c' }), task({ id: 'd', status: 'open', submittedAt: null })])
    const views = await service.list(manager, 'all', ['open', 'in_progress'])
    expect(resolver.resolve).toHaveBeenCalledTimes(1)
    expect(views.map((v) => v.acceptance_degraded)).toEqual([true, true, true, null])
  })

  test('scope accept carries acceptance_degraded false when the owner row is in force', async () => {
    const { repo, service } = build(['m1'], false)
    repo.list.mockResolvedValue([task()])
    expect((await service.list(manager, 'accept', []))[0]).toMatchObject({ acceptance_degraded: false, no_acceptor: false })
  })

  test('mine never carries the flags', async () => {
    const { repo, service } = build()
    repo.list.mockResolvedValue([task()])
    expect((await service.list(accountant, 'mine', ['in_progress']))[0]).toMatchObject({ acceptance_degraded: null, no_acceptor: null })
  })
})

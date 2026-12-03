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
  stepCode: 'S7', subjectKind: 'settlement_period', subjectId: 'per1', needsAcceptance: true, submittedAt: SUBMITTED, outcomeVi: 'Khớp sổ giấy', goalKey: null, ...o,
})
const accountant = { userId: 'a1', role: 'accountant' as const, htxCode: 'TC' }
const manager = { userId: 'm1', role: 'manager' as const, htxCode: 'TC' }
const officer = { userId: 'o1', role: 'officer' as const, htxCode: 'TC' }

function build(managers = ['m1', 'm2']) {
  const repo = {
    list: jest.fn().mockResolvedValue([]), find: jest.fn(), transition: jest.fn(), reassign: jest.fn(),
    submit: jest.fn(), accept: jest.fn(), reject: jest.fn(),
  }
  const directory = {
    usersStrict: jest.fn().mockResolvedValue([
      ...managers.map((id) => ({ kind: 'user', ref: `user:${id}`, name: id, role: 'manager' })),
      { kind: 'user', ref: 'user:o1', name: 'o1', role: 'officer' },
    ]),
  }
  return { repo, directory, service: new StaffTaskService(repo as never, directory as never) }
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
    await expect(service.submit(viewer, 't1', null)).rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.submit).not.toHaveBeenCalled()
  })

  test('a task of another cooperative is 404, a task that needs no acceptance is 409', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValueOnce(null).mockResolvedValueOnce(task({ needsAcceptance: false, stepCode: null }))
    await expect(service.submit(accountant, 't1', null)).rejects.toBeInstanceOf(NotFoundError)
    await expect(service.submit(accountant, 't1', null)).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    expect(repo.submit).not.toHaveBeenCalled()
  })
})

describe('accept and reject', () => {
  test('another manager accepts; the repository is told it is not an own-task exception', async () => {
    const { repo, service } = build()
    repo.find.mockResolvedValue(task())
    repo.accept.mockResolvedValue(task({ status: 'done', doneAt: SUBMITTED }))
    const view = await service.accept(manager, 't1')
    expect(repo.accept).toHaveBeenCalledWith('TC', 't1', 'm1', false)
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

  test('a manager cannot accept their own task while another manager exists', async () => {
    const { repo, service } = build(['m1', 'm2'])
    repo.find.mockResolvedValue(task({ assigneeRef: 'm1' }))
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'SELF_ACCEPTANCE_FORBIDDEN' })
    await expect(service.reject(manager, 't1', 'sai')).rejects.toMatchObject({ code: 'SELF_ACCEPTANCE_FORBIDDEN' })
    expect(repo.accept).not.toHaveBeenCalled()
  })

  test('the only manager may accept their own task, and the repository is told so for the audit event', async () => {
    const { repo, service } = build(['m1'])
    repo.find.mockResolvedValue(task({ assigneeRef: 'm1' }))
    repo.accept.mockResolvedValue(task({ assigneeRef: 'm1', status: 'done' }))
    await service.accept(manager, 't1')
    expect(repo.accept).toHaveBeenCalledWith('TC', 't1', 'm1', true)
  })

  test('with the directory down an own-task acceptance is a 503, never a yes', async () => {
    const { repo, directory, service } = build()
    repo.find.mockResolvedValue(task({ assigneeRef: 'm1' }))
    directory.usersStrict.mockRejectedValue(new PolicyCheckUnavailableError())
    await expect(service.accept(manager, 't1')).rejects.toMatchObject({ code: 'POLICY_CHECK_UNAVAILABLE' })
    expect(repo.accept).not.toHaveBeenCalled()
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
  test('scope accept is for managers, shows only what waits and leaves out their own tasks unless they are the only manager', async () => {
    const { repo, service } = build(['m1', 'm2'])
    await expect(service.list(officer, 'accept', ['open'])).rejects.toBeInstanceOf(ForbiddenError)
    await expect(service.list(accountant, 'accept', ['open'])).rejects.toBeInstanceOf(ForbiddenError)
    await service.list(manager, 'accept', ['open'])
    expect(repo.list).toHaveBeenLastCalledWith('TC', { statuses: ['in_progress'], awaitingAcceptance: true, excludeAssigneeUserId: 'm1' })
    const sole = build(['m1'])
    await sole.service.list(manager, 'accept', ['open'])
    expect(sole.repo.list).toHaveBeenLastCalledWith('TC', { statuses: ['in_progress'], awaitingAcceptance: true, excludeAssigneeUserId: undefined })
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
      subject_href: '/accountant/settlements/per1', needs_acceptance: true, goal_key: null, conversation_href: null,
    })
    expect(plain).toMatchObject({ step_code: null, standard_vi: null, subject_href: null, needs_acceptance: false, awaiting_acceptance: false, submitted_at: null })
    expect((await service.list(manager, 'all', ['in_progress']))[0].subject_href).toBe('/manager/settlements/per1')
  })
})

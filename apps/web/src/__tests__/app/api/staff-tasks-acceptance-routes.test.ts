/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as list } from '@/app/api/staff-tasks/route'
import { POST as start } from '@/app/api/staff-tasks/[id]/start/route'
import { POST as done } from '@/app/api/staff-tasks/[id]/done/route'
import { POST as submit } from '@/app/api/staff-tasks/[id]/submit/route'
import { POST as accept } from '@/app/api/staff-tasks/[id]/accept/route'
import { POST as reject } from '@/app/api/staff-tasks/[id]/reject/route'
import { GET as assignees } from '@/app/api/staff-tasks/assignees/route'
import { POST as reassign } from '@/app/api/staff-tasks/[id]/reassign/route'
import { ConflictError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const repo = { list: jest.fn(), find: jest.fn(), transition: jest.fn(), reassign: jest.fn(), submit: jest.fn(), accept: jest.fn(), reject: jest.fn() }
const listUsersByRole = jest.fn()
const findOwner = jest.fn()

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({ PostgresStaffTaskRepository: jest.fn(() => repo) }))
jest.mock('@/infrastructure/db/agent/PostgresStepOwnerRepository', () => ({ PostgresStepOwnerRepository: jest.fn(() => ({ find: findOwner })) }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn(() => ({ activeRoster: jest.fn().mockResolvedValue([]) })) }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn(() => ({ listUsersByRole })) }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const req = (url: string, body?: unknown) => new Request(`http://web${url}`, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) })
const as = (role: string, userId = 'u1', htxCode = 'TC') => (requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode, htxProfileId: 'p1' })
const SUBMITTED = new Date('2026-12-04T03:00:00Z')
const row = (o = {}) => ({
  id: ID, titleVi: 'Đối chiếu kỳ nháp', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'a1', assigneeName: 'Kế toán',
  status: 'in_progress', sourceKind: 'pilot.S7', sourceSessionId: null, createdAt: new Date('2026-12-02T00:00:00Z'), doneAt: null,
  stepCode: 'S7', subjectKind: 'settlement_period', subjectId: 'per1', needsAcceptance: true, submittedAt: SUBMITTED, outcomeVi: 'Khớp', goalKey: null, dataStatus: null, ...o,
})

describe('staff task acceptance API', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // two managers and no owner row (degraded: any manager); a distinct cooperative per test keeps the directory's cache apart
    findOwner.mockResolvedValue(null)
    listUsersByRole.mockImplementation(async (role: string) => (role === 'manager' ? [{ id: 'm1', full_name: 'Quản lý 1', is_active: true }, { id: 'm2', full_name: 'Quản lý 2', is_active: true }] : []))
  })

  test.each(['farmer'])('the %s role gets 403 on every new route and nothing is read', async (role) => {
    as(role)
    const res = await Promise.all([submit(req('/x', {}), ctx), accept(req('/x', {}), ctx), reject(req('/x', { reason_vi: 'sai' }), ctx), list(req('/api/staff-tasks?scope=accept'), {})])
    expect(res.map((r) => r.status)).toEqual([403, 403, 403, 403])
    expect(Object.values(repo).every((f) => f.mock.calls.length === 0)).toBe(true)
  })

  test('an accountant lists, starts and submits their own task; reassign and the assignee list stay 403', async () => {
    as('accountant', 'a1')
    repo.list.mockResolvedValue([row()])
    const res = await list(req('/api/staff-tasks'), {})
    expect(res.status).toBe(200)
    expect(repo.list).toHaveBeenCalledWith('TC', { assigneeUserId: 'a1', statuses: ['open', 'in_progress'] })
    expect((await res.json()).tasks[0]).toMatchObject({ step_code: 'S7', needs_acceptance: true, awaiting_acceptance: true, subject_href: '/accountant/settlements/per1' })
    repo.find.mockResolvedValue(row({ status: 'open', submittedAt: null }))
    repo.transition.mockResolvedValue(row({ submittedAt: null }))
    expect((await start(req('/x', {}), ctx)).status).toBe(200)
    repo.find.mockResolvedValue(row({ submittedAt: null }))
    repo.submit.mockResolvedValue(row())
    expect((await submit(req('/x', { outcome_vi: 'Khớp' }), ctx)).status).toBe(200)
    expect(repo.submit).toHaveBeenCalledWith('TC', ID, 'a1', 'Khớp', 'user:a1')
    expect((await reassign(req('/x', { assignee_ref: 'user:m1' }), ctx)).status).toBe(403)
    expect((await assignees(req('/x'), {})).status).toBe(403)
    expect((await list(req('/api/staff-tasks?scope=all'), {})).status).toBe(403)
    expect((await list(req('/api/staff-tasks?scope=accept'), {})).status).toBe(403)
  })

  test('submit needs the result of the check: missing, empty or blank is 422 OUTCOME_REQUIRED; an unknown field or a long text is 400; a non-assignee is 403', async () => {
    as('accountant', 'a1')
    repo.find.mockResolvedValue(row({ submittedAt: null }))
    repo.submit.mockResolvedValue(row())
    for (const body of [undefined, {}, { outcome_vi: '' }, { outcome_vi: '   ' }]) {
      const res = await submit(body === undefined ? new Request('http://web/x', { method: 'POST' }) : req('/x', body), ctx)
      expect(res.status).toBe(422)
      expect((await res.json()).error.code).toBe('OUTCOME_REQUIRED')
    }
    expect(repo.submit).not.toHaveBeenCalled()
    expect((await submit(req('/x', { outcome_vi: ' Khớp ' }), ctx)).status).toBe(200)
    expect(repo.submit).toHaveBeenLastCalledWith('TC', ID, 'a1', 'Khớp', 'user:a1')
    expect((await submit(req('/x', { nope: 1 }), ctx)).status).toBe(400)
    expect((await submit(req('/x', { outcome_vi: 'x'.repeat(301) }), ctx)).status).toBe(400)
    as('accountant', 'a2')
    expect((await submit(req('/x', { outcome_vi: 'Khớp' }), ctx)).status).toBe(403)
  })

  test('done on a task that needs acceptance is 403 ACCEPTANCE_REQUIRED, from the assignee and from a manager', async () => {
    repo.find.mockResolvedValue(row())
    for (const [role, id] of [['accountant', 'a1'], ['manager', 'm1']]) {
      as(role, id)
      const res = await done(req('/x', {}), ctx)
      expect(res.status).toBe(403)
      expect((await res.json()).error.code).toBe('ACCEPTANCE_REQUIRED')
    }
    expect(repo.transition).not.toHaveBeenCalled()
  })

  test('another manager accepts (200) and rejects with a reason; the reason is required (400)', async () => {
    as('manager', 'm1', 'T-OK')
    repo.find.mockResolvedValue(row())
    repo.accept.mockResolvedValue(row({ status: 'done', doneAt: SUBMITTED }))
    const res = await accept(req('/x', {}), ctx)
    expect(res.status).toBe(200)
    expect((await res.json()).task).toMatchObject({ status: 'done', awaiting_acceptance: false })
    expect(repo.accept).toHaveBeenCalledWith('T-OK', ID, 'm1')
    repo.reject.mockResolvedValue(row({ submittedAt: null }))
    expect((await reject(req('/x', { reason_vi: 'Số kg chưa khớp' }), ctx)).status).toBe(200)
    expect(repo.reject).toHaveBeenCalledWith('T-OK', ID, 'm1', 'Số kg chưa khớp')
    expect((await reject(req('/x', {}), ctx)).status).toBe(400)
    expect((await reject(req('/x', { reason_vi: '  ' }), ctx)).status).toBe(400)
  })

  test('an officer and an accountant get 403 on accept and reject', async () => {
    for (const role of ['officer', 'accountant']) {
      as(role, 'x1')
      expect((await accept(req('/x', {}), ctx)).status).toBe(403)
      expect((await reject(req('/x', { reason_vi: 'sai' }), ctx)).status).toBe(403)
    }
    expect(repo.accept).not.toHaveBeenCalled()
  })

  test('accept, reject and submit of a task of another cooperative are 404 and the lookup used the caller cooperative', async () => {
    repo.find.mockResolvedValue(null)
    as('manager', 'm1', 'ST')
    expect((await accept(req('/x', {}), ctx)).status).toBe(404)
    expect((await reject(req('/x', { reason_vi: 'sai' }), ctx)).status).toBe(404)
    as('accountant', 'a1', 'ST')
    expect((await submit(req('/x', {}), ctx)).status).toBe(404)
    expect(repo.find.mock.calls).toEqual([['ST', ID], ['ST', ID], ['ST', ID]])
    expect(repo.accept).not.toHaveBeenCalled()
    expect(repo.reject).not.toHaveBeenCalled()
    expect(repo.submit).not.toHaveBeenCalled()
  })

  test('nobody accepts their own work, not even the only manager; and a manager who is not A for the step is 403', async () => {
    as('manager', 'm1', 'T-SELF')
    repo.find.mockResolvedValue(row({ assigneeRef: 'm1' }))
    const res = await accept(req('/x', {}), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('SELF_ACCEPTANCE_FORBIDDEN')
    listUsersByRole.mockImplementation(async (role: string) => (role === 'manager' ? [{ id: 'm1', full_name: 'Quản lý 1', is_active: true }] : []))
    as('manager', 'm1', 'T-SOLE')
    expect((await accept(req('/x', {}), ctx)).status).toBe(403)
    listUsersByRole.mockImplementation(async (role: string) => (role === 'manager' ? [{ id: 'm1', full_name: 'Quản lý 1', is_active: true }, { id: 'm2', full_name: 'Quản lý 2', is_active: true }] : []))
    // A is m2 (core.step_owners): m1 is a manager but not the accountable person
    findOwner.mockResolvedValue({ accountableUserId: 'm2', backupUserId: null })
    as('manager', 'm1', 'T-OWNER')
    repo.find.mockResolvedValue(row())
    const other = await accept(req('/x', {}), ctx)
    expect(other.status).toBe(403)
    expect((await other.json()).error.code).toBe('NOT_ACCEPTOR')
    as('manager', 'm2', 'T-OWNER')
    repo.accept.mockResolvedValue(row({ status: 'done' }))
    expect((await accept(req('/x', {}), ctx)).status).toBe(200)
    expect(repo.accept).toHaveBeenCalledTimes(1)
    expect(repo.accept).toHaveBeenCalledWith('T-OWNER', ID, 'm2')
  })

  test('a task that was not submitted is 409 STAFF_TASK_TRANSITION; a lost race to the repository is 409 too', async () => {
    as('manager', 'm1', 'T-409')
    repo.find.mockResolvedValue(row({ submittedAt: null }))
    const res = await accept(req('/x', {}), ctx)
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('STAFF_TASK_TRANSITION')
    repo.find.mockResolvedValue(row())
    repo.accept.mockRejectedValue(new ConflictError('STAFF_TASK_TRANSITION', 'x'))
    expect((await accept(req('/x', {}), ctx)).status).toBe(409)
  })

  test('scope=accept lists what waits for the manager, not their own tasks', async () => {
    as('manager', 'm1', 'T-ACC')
    repo.list.mockResolvedValue([row()])
    const res = await list(req('/api/staff-tasks?scope=accept'), {})
    expect(repo.list).toHaveBeenCalledWith('T-ACC', { statuses: ['in_progress'], awaitingAcceptance: true })
    expect((await res.json()).tasks[0]).toMatchObject({ awaiting_acceptance: true, step_code: 'S7', standard_vi: expect.any(String), subject_href: '/manager/settlements/per1' })
    as('officer')
    expect((await list(req('/api/staff-tasks?scope=accept'), {})).status).toBe(403)
  })

  test('a malformed task id is 400 on the new routes', async () => {
    as('manager', 'm1')
    const bad = { params: Promise.resolve({ id: 'nope' }) }
    expect((await accept(req('/x', {}), bad)).status).toBe(400)
    expect((await reject(req('/x', { reason_vi: 'sai' }), bad)).status).toBe(400)
    as('accountant', 'a1')
    expect((await submit(req('/x', {}), bad)).status).toBe(400)
  })

  test('reassign of a pilot step task follows the role of the step: another accountant yes, a manager no; the assignee list takes ?task_id', async () => {
    listUsersByRole.mockImplementation(async (role: string) =>
      role === 'accountant' ? [{ id: 'a2', full_name: 'Kế toán 2', is_active: true }] : role === 'manager' ? [{ id: 'm1', full_name: 'Quản lý 1', is_active: true }] : [])
    as('manager', 'm1', 'T-S7')
    repo.find.mockResolvedValue(row({ assigneeRef: 'a1', submittedAt: null }))
    repo.reassign.mockResolvedValue(row({ assigneeRef: 'a2', submittedAt: null }))
    expect((await reassign(req('/x', { assignee_ref: 'user:a2' }), ctx)).status).toBe(200)
    expect((await reassign(req('/x', { assignee_ref: 'user:m1' }), ctx)).status).toBe(422)
    expect(repo.reassign).toHaveBeenCalledTimes(1)
    const res = await assignees(req(`/api/staff-tasks/assignees?task_id=${ID}`), {})
    expect((await res.json()).assignees).toEqual([{ ref: 'user:a2', name: 'Kế toán 2', role: 'accountant' }])
    expect((await assignees(req('/api/staff-tasks/assignees?task_id=nope'), {})).status).toBe(400)
    repo.find.mockResolvedValue(null)
    expect((await assignees(req(`/api/staff-tasks/assignees?task_id=${ID}`), {})).status).toBe(404)
  })

  test('scope=all marks a waiting task with acceptance_degraded', async () => {
    as('manager', 'm1', 'T-DEG')
    repo.list.mockResolvedValue([row()])
    const res = await list(req('/api/staff-tasks?scope=all'), {})
    expect((await res.json()).tasks[0]).toMatchObject({ awaiting_acceptance: true, acceptance_degraded: true, no_acceptor: false })
  })
})

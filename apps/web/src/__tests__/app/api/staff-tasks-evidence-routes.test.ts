/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as list } from '@/app/api/staff-tasks/route'
import { POST as done } from '@/app/api/staff-tasks/[id]/done/route'
import { POST as reassign } from '@/app/api/staff-tasks/[id]/reassign/route'
import { POST as reassignBulkRoute } from '@/app/api/staff-tasks/reassign-bulk/route'
import { requireTenant } from '@/lib/api/tenant'

const repo = { list: jest.fn(), find: jest.fn(), transition: jest.fn(), reassign: jest.fn(), reassignMany: jest.fn(), listUnfinishedUserTasks: jest.fn() }
const listUsersByRole = jest.fn()

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({ PostgresStaffTaskRepository: jest.fn(() => repo) }))
jest.mock('@/infrastructure/db/agent/PostgresStepOwnerRepository', () => ({ PostgresStepOwnerRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue(null) })) }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn(() => ({ activeRoster: jest.fn().mockResolvedValue([]) })) }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn(() => ({ listUsersByRole })) }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const PROPOSAL = '9c2d4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f'
const TICKET_SESSION = '5b6c7d8e-9f01-4a2b-8c3d-4e5f6a7b8c9d'
const SESSION = '7a1f0c52-3b64-4d0e-8a55-1e2f3a4b5c6d'
const reassignBulk = (request: Request) => reassignBulkRoute(request, {})
const ctx = { params: Promise.resolve({ id: ID }) }
const req = (url: string, body?: unknown) => new Request(`http://web${url}`, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) })
let seq = 0
const as = (role: string, userId = 'u1') => (requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode: `E${seq}`, htxProfileId: 'p1' })
const row = (o = {}) => ({
  id: ID, titleVi: 'Việc', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'An', status: 'open',
  sourceKind: 'care.handoff', sourceSessionId: null, createdAt: new Date('2026-12-02T00:00:00Z'), doneAt: null, stepCode: null, subjectKind: null,
  subjectId: null, needsAcceptance: false, submittedAt: null, outcomeVi: null, goalKey: null, dataStatus: null, ...o,
})

beforeEach(() => {
  jest.clearAllMocks()
  seq += 1 // a distinct cooperative per test keeps the directory cache apart
  listUsersByRole.mockImplementation(async (role: string) => (role === 'officer' ? [{ id: 'u2', full_name: 'Bình', is_active: true }] : role === 'manager' ? [{ id: 'm1', full_name: 'Trưởng', is_active: true }] : []))
})
afterEach(() => { delete process.env.DXOS_STAFF_TASK_HANDOVER })
const on = () => { process.env.DXOS_STAFF_TASK_HANDOVER = '1' }

describe('source_ref on every task (a read addition, switch or not)', () => {
  test.each([
    ['manager', { sourceSessionId: SESSION }, { kind: 'conversation', href: `/manager/conversations/${SESSION}` }],
    ['officer', { sourceSessionId: SESSION }, { kind: 'conversation', href: `/officer/conversations/${SESSION}` }],
    ['accountant', { sourceSessionId: SESSION }, null],
    ['manager', { subjectKind: 'settlement_period', subjectId: 'per 1', stepCode: 'S7', sourceKind: 'pilot.S7', sourceSessionId: SESSION }, { kind: 'settlement', href: '/manager/settlements/per%201' }],
    ['accountant', { subjectKind: 'settlement_period', subjectId: 'per1', stepCode: 'S7', sourceKind: 'pilot.S7' }, { kind: 'settlement', href: '/accountant/settlements/per1' }],
    ['officer', { subjectKind: 'settlement_period', subjectId: 'per1', stepCode: 'S7', sourceKind: 'pilot.S7' }, null],
    ['manager', { subjectKind: 'member_settlement', subjectId: 'ms1' }, { kind: 'settlement', href: '/manager/settlements' }],
    ['accountant', { subjectKind: 'fresh_leaf_ticket', subjectId: 'lt1' }, { kind: 'leaf_ticket', href: '/accountant/leaf-tickets' }],
    ['officer', { subjectKind: 'fresh_leaf_ticket', subjectId: 'lt1' }, null],
    ['accountant', { subjectKind: 'member_settlement', subjectId: 'ms1' }, { kind: 'settlement', href: '/accountant/settlements' }],
    ['officer', { subjectKind: 'member_settlement', subjectId: 'ms1' }, null],
    ['manager', { subjectKind: 'fresh_leaf_ticket', subjectId: 'lt1' }, { kind: 'leaf_ticket', href: '/manager/leaf-tickets' }],
    // a task made from a care ticket has no source session of its own: the conversation of its ticket is the link
    ['manager', { ticketSessionId: TICKET_SESSION }, { kind: 'conversation', href: `/manager/conversations/${TICKET_SESSION}` }],
    ['officer', { ticketSessionId: TICKET_SESSION }, { kind: 'conversation', href: `/officer/conversations/${TICKET_SESSION}` }],
    ['accountant', { ticketSessionId: TICKET_SESSION, proposalId: PROPOSAL }, null],
    // the proposal that made the task: its page loads any status by id for manager and officer; the accountant's API hides the kind (404)
    ['manager', { proposalId: PROPOSAL }, { kind: 'proposal', href: `/manager/ai?proposal=${PROPOSAL}` }],
    ['officer', { proposalId: PROPOSAL, status: 'done' }, { kind: 'proposal', href: `/officer/ai?proposal=${PROPOSAL}` }],
    ['accountant', { proposalId: PROPOSAL }, null],
    ['manager', { sourceSessionId: SESSION, proposalId: PROPOSAL }, { kind: 'conversation', href: `/manager/conversations/${SESSION}` }],
    // a task of any other kind always has its proposal (platform.staff_tasks.proposal_id is NOT NULL), so it links the proposal page
    ['manager', { sourceKind: 'agent.proposal', proposalId: PROPOSAL }, { kind: 'proposal', href: `/manager/ai?proposal=${PROPOSAL}` }],
    // a task made from a quick note: no notes page exists yet, and its proposal is the owner's own bookkeeping, so no link at all (WP06-02)
    ['manager', { sourceKind: 'workspace.note', proposalId: PROPOSAL }, null],
    ['officer', { sourceKind: 'workspace.note', proposalId: PROPOSAL }, null],
    ['accountant', { sourceKind: 'workspace.note', proposalId: PROPOSAL }, null],
    // a verification task of an anomaly hypothesis: its proposal is private to the requester, so no link for anyone (WP18-02)
    ['manager', { sourceKind: 'anomaly.verify', proposalId: PROPOSAL }, null],
    ['officer', { sourceKind: 'anomaly.verify', proposalId: PROPOSAL }, null],
    ['accountant', { sourceKind: 'anomaly.verify', proposalId: PROPOSAL }, null],
  ])('%s, %j -> %j', async (role, fields, expected) => {
    as(role)
    repo.list.mockResolvedValue([row(fields)])
    const res = await list(req('/api/staff-tasks'), {})
    const task = (await res.json()).tasks[0]
    expect(task.source_ref).toEqual(expected)
    expect(task).toHaveProperty('conversation_href')
    expect(task).toHaveProperty('subject_href')
  })
})

describe('priority on every task (WP06-02)', () => {
  test.each([[{ priority: 'must' }, 'must'], [{ priority: null }, null], [{}, null]])('%j -> %s', async (fields, expected) => {
    as('manager')
    repo.list.mockResolvedValue([row(fields)])
    expect((await (await list(req('/api/staff-tasks'), {})).json()).tasks[0].priority).toBe(expected)
  })
})

describe('by role (GET /api/staff-tasks)', () => {
  test('scope mine is bound to the session user, whatever the query says', async () => {
    as('officer', 'u1')
    repo.list.mockResolvedValue([])
    await list(req('/api/staff-tasks?scope=mine&assignee=u9&user=u9&userId=u9'), {})
    expect(repo.list).toHaveBeenCalledWith(`E${seq}`, { assigneeUserId: 'u1', statuses: ['open', 'in_progress'] })
  })

  test.each(['officer', 'accountant'])('scope all and accept are 403 for the %s and read nothing', async (role) => {
    as(role)
    expect((await list(req('/api/staff-tasks?scope=all'), {})).status).toBe(403)
    expect((await list(req('/api/staff-tasks?scope=accept'), {})).status).toBe(403)
    expect(repo.list).not.toHaveBeenCalled()
  })

  test('a manager reads the whole cooperative; the cooperative is the session one', async () => {
    as('manager', 'm1')
    repo.list.mockResolvedValue([])
    expect((await list(req('/api/staff-tasks?scope=all'), {})).status).toBe(200)
    expect(repo.list).toHaveBeenCalledWith(`E${seq}`, { statuses: ['open', 'in_progress'] })
  })

  test('a farmer is refused', async () => {
    as('farmer')
    expect((await list(req('/api/staff-tasks'), {})).status).toBe(403)
  })
})

describe('reason on handover: POST /api/staff-tasks/[id]/reassign', () => {
  const ref = { assignee_ref: 'user:u2' }
  beforeEach(() => { repo.find.mockResolvedValue(row()); repo.reassign.mockResolvedValue(row({ assigneeRef: 'u2', assigneeName: 'Bình' })) })

  test('switch off: no reason needed, nothing extra reaches the repository, a stray reason_code is ignored', async () => {
    as('manager', 'm1')
    expect((await reassign(req('/x', ref), ctx)).status).toBe(200)
    expect(repo.reassign).toHaveBeenLastCalledWith(`E${seq}`, ID, { kind: 'user', ref: 'u2', name: 'Bình' }, 'user:m1')
    expect((await reassign(req('/x', { ...ref, reason_code: 'nonsense' }), ctx)).status).toBe(200)
    expect(repo.reassign.mock.calls[1]).toHaveLength(4)
  })

  test.each([[{}], [{ reason_code: 'nonsense' }], [{ reason_code: '' }], [{ reason_code: 'Vì anh A nghỉ' }]])('switch on: %j is 400 and nothing changes', async (extra) => {
    on(); as('manager', 'm1')
    expect((await reassign(req('/x', { ...ref, ...extra }), ctx)).status).toBe(400)
    expect(repo.reassign).not.toHaveBeenCalled()
  })

  test.each(['absence', 'workload', 'wrong_person', 'role_change', 'left_cooperative'])('switch on: %s is accepted and passed to the repository', async (code) => {
    on(); as('manager', 'm1')
    expect((await reassign(req('/x', { ...ref, reason_code: code }), ctx)).status).toBe(200)
    expect(repo.reassign).toHaveBeenLastCalledWith(`E${seq}`, ID, { kind: 'user', ref: 'u2', name: 'Bình' }, 'user:m1', code)
  })

  test('switch on: the role comes before the body, so an officer without a reason gets 403, not 400', async () => {
    on(); as('officer')
    expect((await reassign(req('/x', ref), ctx)).status).toBe(403)
    expect((await reassign(req('/x', {}), ctx)).status).toBe(403)
    expect(repo.find).not.toHaveBeenCalled()
    expect(repo.reassign).not.toHaveBeenCalled()
  })

  test('switch off: an officer without a ref is 400 and with one is 403, as before', async () => {
    as('officer')
    expect((await reassign(req('/x', {}), ctx)).status).toBe(400)
    expect((await reassign(req('/x', ref), ctx)).status).toBe(403)
  })

  test('switch on: a non-member is still 422 and an officer still 403', async () => {
    on(); as('manager', 'm1')
    expect((await reassign(req('/x', { assignee_ref: 'user:ghost', reason_code: 'absence' }), ctx)).status).toBe(422)
    as('officer')
    expect((await reassign(req('/x', { ...ref, reason_code: 'absence' }), ctx)).status).toBe(403)
    expect(repo.reassign).not.toHaveBeenCalled()
  })
})

describe('reason on bulk handover: POST /api/staff-tasks/reassign-bulk', () => {
  const body = { from_ref: 'user:gone', to_ref: 'user:u2' }
  test('switch off: still 404 before any read', async () => {
    as('manager', 'm1')
    expect((await reassignBulk(req('/api/staff-tasks/reassign-bulk', { ...body, reason_code: 'absence' }))).status).toBe(404)
    expect(Object.values(repo).every((f) => f.mock.calls.length === 0)).toBe(true)
  })

  test.each([[{}], [{ reason_code: 'nonsense' }]])('switch on: %j is 400 and nothing is changed', async (extra) => {
    on(); as('manager', 'm1')
    expect((await reassignBulk(req('/x', { ...body, ...extra }))).status).toBe(400)
    expect(repo.reassignMany).not.toHaveBeenCalled()
  })

  test('switch on: a valid reason goes to the repository once for the whole batch', async () => {
    on(); as('manager', 'm1')
    repo.listUnfinishedUserTasks.mockResolvedValue([row({ assigneeRef: 'gone' })])
    repo.reassignMany.mockResolvedValue([row({ assigneeRef: 'u2' })])
    const res = await reassignBulk(req('/x', { ...body, reason_code: 'left_cooperative' }))
    expect(res.status).toBe(200)
    expect(repo.reassignMany).toHaveBeenCalledWith(`E${seq}`, 'gone', [ID], { kind: 'user', ref: 'u2', name: 'Bình' }, 'user:m1', 'left_cooperative')
  })
})

describe('what a bulk handover leaves behind is reported, never silent', () => {
  const body = { from_ref: 'user:gone', to_ref: 'user:u2', reason_code: 'absence' }
  let n = 0
  const mk = (o = {}) => row({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, assigneeRef: 'gone', ...o })

  test('a task the target cannot hold, a task it must not accept, a task that changed and a moved one: all four are accounted for', async () => {
    on(); as('manager', 'm1')
    // officer u2 may hold a plain task, not a step S7 (accountant); an S8-less acceptance case needs a manager target, so use CHANGED for the third
    const moved = mk()
    const wrongRole = mk({ stepCode: 'S7', sourceKind: 'pilot.S7', subjectKind: 'settlement_period', subjectId: 'p1', needsAcceptance: true })
    const changed = mk()
    repo.listUnfinishedUserTasks.mockResolvedValue([moved, wrongRole, changed])
    repo.reassignMany.mockResolvedValue([row({ id: moved.id, assigneeRef: 'u2' })])
    const res = await reassignBulk(req('/x', body))
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.moved.map((t: { id: string }) => t.id)).toEqual([moved.id])
    expect(out.not_moved).toEqual([
      { task_id: wrongRole.id, title_vi: 'Việc', reason: 'ROLE_CANNOT_HOLD' },
      { task_id: changed.id, title_vi: 'Việc', reason: 'CHANGED' },
    ])
    expect(out.remaining).toBe(0)
    // every task of the leaver is in exactly one of the three answers
    const accounted = [...out.moved.map((t: { id: string }) => t.id), ...out.not_moved.map((t: { task_id: string }) => t.task_id)]
    expect(accounted.sort()).toEqual([moved.id, wrongRole.id, changed.id].sort())
  })

  test('ACCEPTOR_IS_TARGET is reported: the target holds the step and is also its only acceptor', async () => {
    on(); as('manager', 'm1')
    // x1 is both an accountant (holds S7) and the only active manager (the degraded acceptor)
    listUsersByRole.mockImplementation(async (role: string) => (role === 'manager' || role === 'accountant' ? [{ id: 'x1', full_name: 'Một người', is_active: true }] : []))
    const t = mk({ stepCode: 'S7', sourceKind: 'pilot.S7', subjectKind: 'settlement_period', subjectId: 'p2', needsAcceptance: true })
    repo.listUnfinishedUserTasks.mockResolvedValue([t])
    repo.reassignMany.mockResolvedValue([])
    const out = await (await reassignBulk(req('/x', { ...body, to_ref: 'user:x1' }))).json()
    expect(out.moved).toEqual([])
    expect(out.not_moved).toEqual([{ task_id: t.id, title_vi: 'Việc', reason: 'ACCEPTOR_IS_TARGET' }])
    expect(out.remaining).toBe(0)
  })

  test('over the cap of 200: the cut is announced in remaining and only 200 are attempted', async () => {
    on(); as('manager', 'm1')
    const all = Array.from({ length: 203 }, () => mk())
    repo.listUnfinishedUserTasks.mockResolvedValue(all)
    repo.reassignMany.mockImplementation(async (_h: string, _f: string, ids: string[]) => ids.map((id) => row({ id, assigneeRef: 'u2' })))
    const out = await (await reassignBulk(req('/x', body))).json()
    expect(repo.reassignMany.mock.calls[0][2]).toHaveLength(200)
    expect(out.moved).toHaveLength(200)
    expect(out.remaining).toBe(3)
    expect(out.not_moved).toEqual([])
  })
})

describe('outcome on completion: POST /api/staff-tasks/[id]/done', () => {
  beforeEach(() => { repo.find.mockResolvedValue(row()); repo.transition.mockResolvedValue(row({ status: 'done' })) })

  test('switch off: no body is read and the repository call is what it was', async () => {
    as('officer')
    expect((await done(req('/x'), ctx)).status).toBe(200)
    expect((await done(req('/x', { outcome_vi: 'Đã xong' }), ctx)).status).toBe(200)
    for (const call of repo.transition.mock.calls) expect(call).toEqual([`E${seq}`, ID, 'done', 'user:u1', 'u1'])
  })

  test.each([[undefined], [{}], [{ outcome_vi: '' }], [{ outcome_vi: '   ' }], [{ outcome_vi: 'x'.repeat(301) }]])('switch on: %j is 400 and nothing changes', async (b) => {
    on(); as('officer')
    expect((await done(req('/x', b), ctx)).status).toBe(400)
    expect(repo.transition).not.toHaveBeenCalled()
  })

  test('switch on: a valid outcome is trimmed and stored with the transition', async () => {
    on(); as('officer')
    expect((await done(req('/x', { outcome_vi: '  Đã gọi lại, khách hài lòng  ' }), ctx)).status).toBe(200)
    expect(repo.transition).toHaveBeenCalledWith(`E${seq}`, ID, 'done', 'user:u1', 'u1', 'Đã gọi lại, khách hài lòng')
  })

  test('switch on: a task that needs acceptance is still 403 ACCEPTANCE_REQUIRED, with or without an outcome', async () => {
    on(); as('officer')
    repo.find.mockResolvedValue(row({ needsAcceptance: true, status: 'in_progress', stepCode: 'S7' }))
    for (const b of [undefined, {}, { outcome_vi: 'Xong' }]) {
      const res = await done(req('/x', b), ctx)
      expect(res.status).toBe(403)
      expect((await res.json()).error.code).toBe('ACCEPTANCE_REQUIRED')
    }
    expect(repo.transition).not.toHaveBeenCalled()
  })

  test('switch on: another person task and an unknown task answer 403 and 404 before the outcome is looked at', async () => {
    on(); as('officer')
    repo.find.mockResolvedValue(row({ assigneeRef: 'u9' }))
    expect((await done(req('/x', {}), ctx)).status).toBe(403)
    repo.find.mockResolvedValue(null)
    expect((await done(req('/x', {}), ctx)).status).toBe(404)
    expect(repo.transition).not.toHaveBeenCalled()
  })

  test('switch on: another person task is still 403 even with an outcome', async () => {
    on(); as('officer')
    repo.find.mockResolvedValue(row({ assigneeRef: 'u9' }))
    expect((await done(req('/x', { outcome_vi: 'Xong' }), ctx)).status).toBe(403)
    expect(repo.transition).not.toHaveBeenCalled()
  })
})

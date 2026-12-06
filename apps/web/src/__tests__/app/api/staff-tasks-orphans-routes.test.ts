/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { dynamic as orphansDynamic, GET as orphansRoute } from '@/app/api/staff-tasks/orphans/route'
import { POST as reassignBulkRoute } from '@/app/api/staff-tasks/reassign-bulk/route'
import { requireTenant } from '@/lib/api/tenant'

const repo = { list: jest.fn(), listUnfinishedUserTasks: jest.fn(), find: jest.fn(), reassign: jest.fn(), reassignMany: jest.fn() }
const listUsersByRole = jest.fn()
const findOwner = jest.fn()

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({ PostgresStaffTaskRepository: jest.fn(() => repo) }))
jest.mock('@/infrastructure/db/agent/PostgresStepOwnerRepository', () => ({ PostgresStepOwnerRepository: jest.fn(() => ({ find: findOwner })) }))
jest.mock('@/infrastructure/db/agent/PrismaStaffSyncRepository', () => ({ PrismaStaffSyncRepository: jest.fn(() => ({ activeRoster: jest.fn().mockResolvedValue([]) })) }))
jest.mock('@/infrastructure/db/auth/keycloak-admin.adapter', () => ({ KeycloakAdminAdapter: jest.fn(() => ({ listUsersByRole })) }))

const orphans = () => orphansRoute(new Request('http://web/api/staff-tasks/orphans'), {})
const reassignBulk = (request: Request) => reassignBulkRoute(request, {})

let htx = 'T0'
let seq = 0
const as = (role: string, userId = 'm1') => (requireTenant as jest.Mock).mockResolvedValue({ userId, role, htxCode: htx, htxProfileId: 'p1' })
// WP05-04: a bulk handover names its reason; the default keeps these tests about what they were about.
const post = (body: Record<string, unknown>) => new Request('http://web/api/staff-tasks/reassign-bulk', { method: 'POST', body: JSON.stringify({ reason_code: 'absence', ...body }) })
const member = (id: string) => ({ id, full_name: `Tên ${id}`, is_active: true })
/** The cooperative's active members by role (a departed member is simply absent). */
const members = (byRole: Record<string, string[]>) =>
  listUsersByRole.mockImplementation(async (role: string, code: string) => {
    expect(code).toBe(htx)
    return (byRole[role] ?? []).map(member)
  })

let n = 0
const task = (o: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, titleVi: 'Việc', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user', assigneeRef: 'gone',
  assigneeName: 'Đã nghỉ', status: 'open', sourceKind: 'chat.handoff', sourceSessionId: null, createdAt: new Date('2026-12-02T00:00:00Z'), doneAt: null,
  stepCode: null, subjectKind: null, subjectId: null, needsAcceptance: false, submittedAt: null, outcomeVi: null, goalKey: null, dataStatus: null, ...o,
})
const step = (code: string, o: Record<string, unknown> = {}) =>
  task({ stepCode: code, sourceKind: `pilot.${code}`, subjectKind: 'settlement_period', subjectId: `per${++seq}`, needsAcceptance: code === 'S7', ...o })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_STAFF_TASK_HANDOVER = '1'
  htx = `T${++seq}`
  findOwner.mockResolvedValue(null)
  members({ manager: ['m1', 'm2'], officer: ['o1'], accountant: ['a1'] })
})
afterEach(() => { delete process.env.DXOS_STAFF_TASK_HANDOVER })
const untouched = () => Object.values(repo).every((f) => f.mock.calls.length === 0)

describe('the handover switch (DXOS_STAFF_TASK_HANDOVER)', () => {
  it('marks GET orphans handler as force-dynamic so build-time flags do not cache 404', () => {
    expect(orphansDynamic).toBe('force-dynamic')
  })
  const body = { from_ref: 'user:gone', to_ref: 'user:o1' }
  test.each([['unset', undefined], ['empty', ''], ['0', '0'], ['no', 'no'], ['off', 'off']])('%s: both routes answer 404 before any session or database read', async (_n, value) => {
    if (value === undefined) delete process.env.DXOS_STAFF_TASK_HANDOVER
    else process.env.DXOS_STAFF_TASK_HANDOVER = value
    as('manager')
    expect((await orphans()).status).toBe(404)
    expect((await reassignBulk(post(body))).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(untouched()).toBe(true)
    expect(listUsersByRole).not.toHaveBeenCalled()
  })

  test.each([['1'], ['true'], [' TRUE ']])('%p: both routes work', async (value) => {
    process.env.DXOS_STAFF_TASK_HANDOVER = value
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([])
    repo.reassignMany.mockResolvedValue([])
    expect((await orphans()).status).toBe(200)
    expect((await reassignBulk(post(body))).status).toBe(200)
  })
})

describe('GET /api/staff-tasks/orphans', () => {
  test.each(['farmer', 'officer', 'accountant'])('the %s role gets 403 and nothing is read', async (role) => {
    as(role)
    expect((await orphans()).status).toBe(403)
    expect(untouched()).toBe(true)
    expect(listUsersByRole).not.toHaveBeenCalled()
  })

  test('a manager sees the tasks of people who left, with the reason, and not those of active members', async () => {
    as('manager')
    const left = task({ assigneeRef: 'gone' })
    repo.listUnfinishedUserTasks.mockResolvedValue([left, task({ assigneeRef: 'o1', assigneeName: 'Cán bộ' }), task({ assigneeRef: 'm2' })])
    const res = await orphans()
    expect(res.status).toBe(200)
    expect(repo.listUnfinishedUserTasks).toHaveBeenCalledWith(htx)
    const body = await res.json()
    expect(body.orphans.map((t: { id: string; orphan_reason: string }) => [t.id, t.orphan_reason])).toEqual([[left.id, 'assignee_inactive']])
    expect(body.orphans[0]).toMatchObject({ assignee_ref: 'user:gone', status: 'open' })
  })

  test('a task waiting for acceptance that nobody can accept is listed; one somebody else can accept is not', async () => {
    as('manager', 'm1')
    const submitted = (ref: string) => step('S7', { assigneeRef: ref, status: 'in_progress', submittedAt: new Date('2026-12-04T03:00:00Z') })
    members({ manager: ['m1'], officer: [], accountant: ['a1'] }) // m1 is the only manager
    const stuck = submitted('m1') // the only possible acceptor submitted it himself
    const fine = submitted('a1') // m1 can accept this one
    repo.listUnfinishedUserTasks.mockResolvedValue([stuck, fine])
    const body = await (await orphans()).json()
    expect(body.orphans.map((t: { id: string; orphan_reason: string }) => [t.id, t.orphan_reason])).toEqual([[stuck.id, 'no_acceptor']])
  })

  test('nobody can accept when the cooperative has no active manager at all', async () => {
    as('manager', 'm1')
    members({ manager: [], officer: [], accountant: ['a1'] })
    const waiting = step('S7', { assigneeRef: 'a1', status: 'in_progress', submittedAt: new Date('2026-12-04T03:00:00Z') })
    repo.listUnfinishedUserTasks.mockResolvedValue([waiting])
    expect((await (await orphans()).json()).orphans.map((t: { orphan_reason: string }) => t.orphan_reason)).toEqual(['no_acceptor'])
  })

  test('an unreadable directory is 503 and never an empty list', async () => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([task()])
    listUsersByRole.mockRejectedValue(new Error('keycloak down'))
    const res = await orphans()
    expect(res.status).toBe(503)
    expect((await res.json()).orphans).toBeUndefined()
  })

  test('only the cooperative of the caller is asked, whoever calls', async () => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([])
    expect(await (await orphans()).json()).toEqual({ orphans: [] })
    expect(repo.listUnfinishedUserTasks).toHaveBeenCalledTimes(1)
    expect(repo.listUnfinishedUserTasks.mock.calls[0][0]).toBe(htx)
  })
})

describe('POST /api/staff-tasks/reassign-bulk', () => {
  const movedOf = (tasks: ReturnType<typeof task>[], to = 'o1') => tasks.map((t) => ({ ...t, assigneeRef: to, assigneeName: `Tên ${to}`, submittedAt: null }))

  test.each(['farmer', 'officer', 'accountant'])('the %s role gets 403 and nothing is read or written', async (role) => {
    as(role)
    expect((await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).status).toBe(403)
    expect(untouched()).toBe(true)
  })

  test.each([
    ['no body', undefined], ['empty', {}], ['missing to_ref', { from_ref: 'user:gone' }], ['empty ref', { from_ref: '', to_ref: 'user:o1' }],
    ['an unknown field', { from_ref: 'user:gone', to_ref: 'user:o1', all: true }], ['a number', { from_ref: 1, to_ref: 2 }],
  ])('%s is 400 and nothing is written', async (_n, body) => {
    as('manager')
    const res = await reassignBulk(body === undefined ? new Request('http://web/x', { method: 'POST' }) : post(body))
    expect(res.status).toBe(400)
    expect(repo.reassignMany).not.toHaveBeenCalled()
  })

  test.each([
    ['a roster ref as the source', 'E1', 'user:o1'], ['a roster ref as the target', 'user:gone', 'E1'], ['the same person', 'user:o1', 'user:o1'],
    ['a target who is not an active member', 'user:gone', 'user:nobody'], ['a farmer as the target', 'user:gone', 'user:f1'],
  ])('%s is 422 INVALID_ASSIGNEE and nothing is written', async (_n, from, to) => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([task()])
    const res = await reassignBulk(post({ from_ref: from, to_ref: to }))
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('INVALID_ASSIGNEE')
    expect(repo.reassignMany).not.toHaveBeenCalled()
  })

  test('moves every not-done task of the person to an active officer in one call, by the manager, and lists them', async () => {
    as('manager', 'm1')
    const tasks = [task(), task({ status: 'in_progress' })]
    repo.listUnfinishedUserTasks.mockResolvedValue(tasks)
    repo.reassignMany.mockResolvedValue(movedOf(tasks))
    const res = await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))
    expect(res.status).toBe(200)
    expect(repo.listUnfinishedUserTasks).toHaveBeenCalledWith(htx, 'gone')
    expect(repo.reassignMany).toHaveBeenCalledWith(htx, 'gone', tasks.map((t) => t.id), { kind: 'user', ref: 'o1', name: 'Tên o1' }, 'user:m1', 'absence')
    const body = await res.json()
    expect(body.moved.map((t: { id: string }) => t.id)).toEqual(tasks.map((t) => t.id))
    expect(body.moved[0]).toMatchObject({ assignee_ref: 'user:o1', submitted_at: null })
    expect(body.not_moved).toEqual([])
  })

  test('the role is checked before the body: an officer with a bad body gets 403, a manager 400', async () => {
    as('officer')
    expect((await reassignBulk(post({ nope: 1 }))).status).toBe(403)
    expect((await reassignBulk(new Request('http://web/x', { method: 'POST' }))).status).toBe(403)
    as('manager')
    expect((await reassignBulk(post({ nope: 1 }))).status).toBe(400)
    expect(repo.reassignMany).not.toHaveBeenCalled()
  })

  test('degraded acceptance (no owner row): a target who is the only manager keeps the task behind, one of two managers receives it', async () => {
    as('manager', 'm1')
    const s7 = step('S7', { assigneeRef: 'gone', status: 'in_progress', submittedAt: new Date('2026-12-04T03:00:00Z') })
    repo.listUnfinishedUserTasks.mockResolvedValue([s7])
    repo.reassignMany.mockResolvedValue([])
    members({ manager: ['m3'], officer: [], accountant: ['m3', 'a1'] }) // findOwner gives null: any manager accepts, and the only one is the target
    const alone = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:m3' }))).json()
    expect(alone.not_moved).toEqual([expect.objectContaining({ task_id: s7.id, reason: 'ACCEPTOR_IS_TARGET' })])
    expect(repo.reassignMany.mock.calls[0][2]).toEqual([])
    htx = `T${++seq}` // the directory caches a cooperative's members for minutes
    as('manager', 'm1')
    members({ manager: ['m1', 'm3'], officer: [], accountant: ['m3', 'a1'] })
    repo.reassignMany.mockResolvedValue(movedOf([s7], 'm3'))
    const two = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:m3' }))).json()
    expect(two.not_moved).toEqual([])
    expect(repo.reassignMany.mock.calls[1][2]).toEqual([s7.id])
  })

  test('at most 200 tasks per call, oldest first: 201 tasks attempt 200 and say remaining 1; the repeat call moves the last one (idempotent: moved tasks leave from_ref)', async () => {
    as('manager')
    const all = Array.from({ length: 201 }, () => task())
    repo.listUnfinishedUserTasks.mockResolvedValueOnce(all)
    repo.reassignMany.mockImplementationOnce(async (_h: string, _f: string, ids: string[]) => movedOf(all.filter((t) => ids.includes(t.id))))
    const first = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()
    expect(repo.reassignMany.mock.calls[0][2]).toEqual(all.slice(0, 200).map((t) => t.id))
    expect(first.moved).toHaveLength(200)
    expect(first.remaining).toBe(1)
    expect(first.not_moved).toEqual([])
    repo.listUnfinishedUserTasks.mockResolvedValueOnce(all.slice(200)) // the 200 moved ones are no longer from_ref's
    repo.reassignMany.mockImplementationOnce(async (_h: string, _f: string, ids: string[]) => movedOf(all.filter((t) => ids.includes(t.id))))
    const second = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()
    expect(repo.reassignMany.mock.calls[1][2]).toEqual([all[200].id])
    expect(second.moved).toHaveLength(1)
    expect(second.remaining).toBe(0)
  })

  test('refused tasks are not attempted and not counted as remaining, so a repeat call makes progress', async () => {
    as('manager')
    const s7 = Array.from({ length: 3 }, () => step('S7', { assigneeRef: 'gone' })) // an officer cannot hold these
    const plain = Array.from({ length: 201 }, () => task())
    repo.listUnfinishedUserTasks.mockResolvedValue([...s7, ...plain])
    repo.reassignMany.mockResolvedValue([])
    const body = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()
    expect(body.not_moved.filter((n: { reason: string }) => n.reason === 'ROLE_CANNOT_HOLD')).toHaveLength(3)
    expect(repo.reassignMany.mock.calls[0][2]).toEqual(plain.slice(0, 200).map((t) => t.id))
    expect(body.remaining).toBe(1)
  })

  test('a person with no task moves nothing and is not an error', async () => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([])
    repo.reassignMany.mockResolvedValue([])
    expect(await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()).toEqual({ moved: [], remaining: 0, not_moved: [] })
  })

  test('a pilot step task goes only to a holder of its role: an officer keeps the S7 task behind, a field task moves', async () => {
    as('manager')
    const s7 = step('S7', { assigneeRef: 'gone' })
    const field = task()
    repo.listUnfinishedUserTasks.mockResolvedValue([s7, field])
    repo.reassignMany.mockResolvedValue(movedOf([field]))
    const body = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()
    expect(repo.reassignMany.mock.calls[0][2]).toEqual([field.id])
    expect(body.moved.map((t: { id: string }) => t.id)).toEqual([field.id])
    expect(body.not_moved).toEqual([{ task_id: s7.id, title_vi: 'Việc', reason: 'ROLE_CANNOT_HOLD' }])
  })

  test('an accountant is not given a field task', async () => {
    as('manager')
    const field = task()
    repo.listUnfinishedUserTasks.mockResolvedValue([field])
    repo.reassignMany.mockResolvedValue([])
    const body = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:a1' }))).json()
    expect(body.not_moved).toEqual([expect.objectContaining({ task_id: field.id, reason: 'ROLE_CANNOT_HOLD' })])
    expect(repo.reassignMany.mock.calls[0][2]).toEqual([])
  })

  test('nobody ends up accepting their own work: a task whose only acceptor is the target stays where it is', async () => {
    as('manager', 'm1')
    // m3 is manager and accountant, the owner of S7: the accountant role may hold the task, and the manager role accepts it
    members({ manager: ['m1', 'm3'], officer: [], accountant: ['a1', 'm3'] })
    findOwner.mockResolvedValue({ accountableUserId: 'm3', backupUserId: null })
    const s7 = step('S7', { assigneeRef: 'gone', status: 'in_progress', submittedAt: new Date('2026-12-04T03:00:00Z') })
    repo.listUnfinishedUserTasks.mockResolvedValue([s7])
    repo.reassignMany.mockResolvedValue([])
    const toTarget = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:m3' }))).json()
    expect(toTarget.not_moved).toEqual([expect.objectContaining({ task_id: s7.id, reason: 'ACCEPTOR_IS_TARGET' })])
    expect(repo.reassignMany.mock.calls[0][2]).toEqual([])
    // the same task goes to another accountant without trouble
    repo.reassignMany.mockResolvedValue(movedOf([s7], 'a1'))
    const ok = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:a1' }))).json()
    expect(ok.not_moved).toEqual([])
    expect(repo.reassignMany.mock.calls[1][2]).toEqual([s7.id])
  })

  test('a task that changed under the call is reported as CHANGED, not silently dropped', async () => {
    as('manager')
    const [a, b] = [task(), task()]
    repo.listUnfinishedUserTasks.mockResolvedValue([a, b])
    repo.reassignMany.mockResolvedValue(movedOf([a]))
    const body = await (await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).json()
    expect(body.moved).toHaveLength(1)
    expect(body.not_moved).toEqual([{ task_id: b.id, title_vi: 'Việc', reason: 'CHANGED' }])
  })

  test('an unreadable directory is 503 and nothing is written', async () => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([task()])
    listUsersByRole.mockRejectedValue(new Error('keycloak down'))
    expect((await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).status).toBe(503)
    expect(repo.reassignMany).not.toHaveBeenCalled()
  })

  test('a failure of the transaction is the answer: no partial result', async () => {
    as('manager')
    repo.listUnfinishedUserTasks.mockResolvedValue([task()])
    const { ConflictError } = jest.requireActual('@/domain/errors')
    repo.reassignMany.mockRejectedValue(new ConflictError('STAFF_TASK_TRANSITION', 'x'))
    expect((await reassignBulk(post({ from_ref: 'user:gone', to_ref: 'user:o1' }))).status).toBe(409)
  })
})

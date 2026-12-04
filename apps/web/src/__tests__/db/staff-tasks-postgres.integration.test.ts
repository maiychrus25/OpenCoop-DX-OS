/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with the init scripts and migrations applied, and only when LAYOUT_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it). Cooperatives carry a per-run suffix so the rows of other tests do not matter.
export {}
const url = process.env.LAYOUT_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

maybe('staff tasks on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let sync: import('@/application/agent/staff/StaffSyncUseCase').StaffSyncUseCase
  let tasks: import('@/infrastructure/db/agent/PostgresStaffTaskRepository').PostgresStaffTaskRepository
  let sessions: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let syncRepo: import('@/infrastructure/db/agent/PrismaStaffSyncRepository').PrismaStaffSyncRepository
  const HTX = `ST${String(Date.now()).slice(-5)}`
  const insertProposal = async (payload: object, status = 'sent_to_staff_app', expiresInHours = 1, edited: object | null = null) => {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at, decided_by, decided_by_name, decided_at, edited_payload)
      VALUES (${HTX}, 'staff', 'staff.task.create', ${JSON.stringify(payload)}::jsonb, 'x', '{"rows":[],"sha256":"e"}'::jsonb, 'medium', ${status},
        ${`k${Math.random()}`}, now() + ${expiresInHours} * interval '1 hour', 'u1', 'Anh Quản lý', '2026-11-27T01:00:00Z', ${edited ? JSON.stringify(edited) : null}::jsonb)
      RETURNING id::text AS id`
    return rows[0].id
  }

  const rowIdOf = async (proposalId: string) =>
    (await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.staff_tasks WHERE proposal_id = ${proposalId}::uuid`)[0].id

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaStaffSyncRepository } = require('@/infrastructure/db/agent/PrismaStaffSyncRepository')
    const { StaffSyncUseCase } = require('@/application/agent/staff/StaffSyncUseCase')
    syncRepo = new PrismaStaffSyncRepository()
    sync = new StaffSyncUseCase(syncRepo, async () => new Map())
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const { PostgresChatSessionRepository } = require('@/infrastructure/db/agent/PostgresChatSessionRepository')
    tasks = new PostgresStaffTaskRepository()
    sessions = new PostgresChatSessionRepository()
  })
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code = ${HTX}`
    await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code = ${HTX}`
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code = ${HTX}`
    await prisma.$executeRaw`DELETE FROM platform.staff_roster WHERE htx_code = ${HTX}`
    await prisma.$disconnect()
  })

  it('GET tasks answers the same JSON for a proposal that was already sent to the staff app', async () => {
    await prisma.$executeRaw`INSERT INTO platform.staff_roster (htx_code, staff_ref, name) VALUES (${HTX}, 'E1', 'Lan')`
    const id = await insertProposal(
      { title_vi: 'Hái chè thửa P-TC-910', due_date: '2026-11-27', assignee_ref: 'E9', source: { kind: 'harvest.approve', proposal_id: 'p-1' } },
      'sent_to_staff_app', 1, { assignee_ref: 'E1', note_vi: 'Mang găng tay' }
    )
    const expired = await insertProposal({ title_vi: 'Hết hạn', due_date: '2026-11-27', assignee_ref: 'E1', source: { kind: 'x' } }, 'sent_to_staff_app', -1)
    await insertProposal({ title_vi: 'Chưa duyệt', due_date: '2026-11-27', assignee_ref: 'E1', source: { kind: 'x' } }, 'proposed')
    await backfill()
    const body = JSON.stringify(await sync.tasks(HTX))
    expect(body).toBe(
      `[{"proposal_id":"${id}","title_vi":"Hái chè thửa P-TC-910","note_vi":"Mang găng tay","parcel_code":null,"due_date":"2026-11-27",` +
        `"assignee_ref":"E1","approved_by_name":"Anh Quản lý","approved_at":"2026-11-27T01:00:00.000Z"}]`
    )
    expect(body).not.toContain(expired)
    // Running the migration again adds nothing.
    await backfill()
    expect((await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.staff_tasks WHERE htx_code = ${HTX}`)[0].n).toBe(1)
  })

  const newTask = (proposalId: string, extra: object = {}) => ({
    htxCode: HTX, proposalId, titleVi: 'Gọi lại khách', noteVi: null, dueDate: '2026-12-05', assigneeKind: 'roster' as const, assigneeRef: 'E1',
    assigneeName: 'Tên trong payload', sourceKind: 'care.handoff', sourceSessionId: null, sourceProposalId: null, ...extra,
  })
  const sessionRow = async (status = 'handed_off') =>
    (await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, last_message_at)
      VALUES (${HTX}, 'zalo', ${`z-${Math.random()}`}, 'cs', ${status}, now() - interval '3 days', now() - interval '3 days') RETURNING id::text AS id`)[0].id
  const taskOf = async (proposalId: string) =>
    (await prisma.$queryRaw<{ status: string; closed_reason: string | null; external_ref: string | null; assignee_name: string }[]>`
      SELECT status, closed_reason, external_ref, assignee_name FROM platform.staff_tasks WHERE proposal_id = ${proposalId}::uuid`)[0]

  it('ack moves the row to in_progress with the external ref, and the proposal to executed with an audit event', async () => {
    const id = await insertProposal({ title_vi: 'Ack', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'x' } })
    expect(await tasks.createFromApproval(newTask(id))).toBe('created')
    expect((await taskOf(id)).assignee_name).toBe('Lan') // the roster's name wins over the payload's
    expect(await syncRepo.acknowledge(HTX, id, 'task-77')).toBe('acknowledged')
    expect(await taskOf(id)).toMatchObject({ status: 'in_progress', external_ref: 'task-77' })
    const p = await prisma.$queryRaw<{ status: string; external_ref: string }[]>`SELECT status, external_ref FROM platform.agent_proposals WHERE id = ${id}::uuid`
    expect(p[0]).toEqual({ status: 'executed', external_ref: 'task-77' })
    const audit = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE op = 'agent.proposal.executed' AND row_id = ${id}`
    expect(audit[0].n).toBe(1)
    expect(await syncRepo.acknowledge(HTX, id, 'task-77')).toBe('already')
    expect(await syncRepo.acknowledge('OTHER', id, 'task-78')).toBe('not_found')
    expect(JSON.stringify(await sync.tasks(HTX))).not.toContain(id) // no longer pending
  })

  it('closing the chat closes its tasks with source_closed; an ack after that still answers 200 and the row stays done', async () => {
    const session = await sessionRow()
    const id = await insertProposal({ title_vi: 'Đóng', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'care.handoff', session_id: session } })
    expect(await tasks.createFromApproval(newTask(id, { sourceSessionId: session }))).toBe('created')
    expect(await sessions.closeCareSession(HTX, session)).not.toBeNull()
    expect(await taskOf(id)).toMatchObject({ status: 'done', closed_reason: 'source_closed' })
    expect(await syncRepo.acknowledge(HTX, id, 'task-88')).toBe('acknowledged')
    expect(await taskOf(id)).toMatchObject({ status: 'done', closed_reason: 'source_closed', external_ref: null })
    expect(JSON.stringify(await sync.tasks(HTX))).not.toContain(id)
  })

  it('the idle close of handed-off chats closes their tasks too, only in its own cooperative', async () => {
    const session = await sessionRow()
    const id = await insertProposal({ title_vi: 'Hết hạn', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'care.handoff', session_id: session } })
    await tasks.createFromApproval(newTask(id, { sourceSessionId: session }))
    expect(await sessions.closeStaleHandedOff(`${HTX}X`, new Date())).toBe(0)
    expect((await taskOf(id)).status).toBe('open')
    expect(await sessions.closeStaleHandedOff(HTX, new Date())).toBeGreaterThanOrEqual(1)
    expect(await taskOf(id)).toMatchObject({ status: 'done', closed_reason: 'source_closed' })
  })

  it('writes no task for a source session that is already closed (spec 5.5 step 2)', async () => {
    const session = await sessionRow('closed')
    const id = await insertProposal({ title_vi: 'Muộn', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'care.handoff', session_id: session } })
    expect(await tasks.createFromApproval(newTask(id, { sourceSessionId: session }))).toBe('source_closed')
    expect(await taskOf(id)).toBeUndefined()
    expect(await tasks.isSourceSessionHandedOff(HTX, session)).toBe(false)
  })

  it('refuses forbidden transitions in SQL and in the repository, and keeps cooperatives apart', async () => {
    const id = await insertProposal({ title_vi: 'Chuyển', due_date: '2026-12-05', assignee_ref: 'u1', source: { kind: 'x' } })
    await tasks.createFromApproval(newTask(id, { assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'Cán bộ' }))
    const [row] = await tasks.list(HTX, { assigneeUserId: 'u1', statuses: ['open'] })
    expect(row).toMatchObject({ titleVi: 'Gọi lại khách', assigneeKind: 'user', status: 'open', dueDate: '2026-12-05' })
    expect(await tasks.transition('OTHER', row.id, 'in_progress', 'user:x')).toBeNull()
    expect((await tasks.transition(HTX, row.id, 'in_progress', 'user:u1'))?.status).toBe('in_progress')
    await expect(tasks.transition(HTX, row.id, 'in_progress', 'user:u1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'open' WHERE id = ${row.id}::uuid`).rejects.toThrow()
    expect((await tasks.reassign(HTX, row.id, { kind: 'roster', ref: 'E1', name: 'Lan' }, 'user:m1'))?.assigneeRef).toBe('E1')
    expect((await tasks.openCountByAssignee(HTX)).get('roster:E1')).toBeGreaterThanOrEqual(1)
    expect((await tasks.transition(HTX, row.id, 'done', 'user:m1'))?.status).toBe('done')
    await expect(tasks.transition(HTX, row.id, 'done', 'user:m1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    await expect(tasks.reassign(HTX, row.id, { kind: 'roster', ref: 'E1', name: 'Lan' }, 'user:m1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
    await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'open', closed_reason = NULL WHERE id = ${row.id}::uuid`).rejects.toThrow()
    expect((await tasks.list(HTX, { statuses: ['done'] })).map((t) => t.id)).toContain(row.id)
  })

  it('records one audit event per successful action and none for a refused one; find is per cooperative', async () => {
    const id = await insertProposal({ title_vi: 'Nhật ký', due_date: '2026-12-05', assignee_ref: 'u1', source: { kind: 'x' } })
    await tasks.createFromApproval(newTask(id, { assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'Cán bộ' }))
    const row = { id: await rowIdOf(id) }
    expect(await tasks.find(HTX, row.id)).toMatchObject({ id: row.id, assigneeRef: 'u1' })
    expect(await tasks.find('OTHER', row.id)).toBeNull()
    await tasks.transition(HTX, row.id, 'in_progress', 'user:u1')
    await expect(tasks.transition(HTX, row.id, 'in_progress', 'user:u1')).rejects.toBeTruthy()
    await tasks.reassign(HTX, row.id, { kind: 'user', ref: 'u2', name: 'Bình' }, 'user:m1')
    await tasks.transition(HTX, row.id, 'done', 'user:u2')
    await expect(tasks.reassign(HTX, row.id, { kind: 'user', ref: 'u3', name: 'x' }, 'user:m1')).rejects.toBeTruthy()
    const events = await prisma.$queryRaw<{ op: string; actor: string }[]>`
      SELECT op, actor FROM audit.events WHERE op LIKE 'staff.task.%' AND row_id = ${row.id} ORDER BY id`
    expect(events).toEqual([
      { op: 'staff.task.started', actor: 'user:u1' },
      { op: 'staff.task.reassigned', actor: 'user:m1' },
      { op: 'staff.task.done', actor: 'user:u2' },
    ])
  })

  it('a roster task given to a web user leaves the staff app list and its ack no longer moves it', async () => {
    await prisma.$executeRaw`INSERT INTO platform.staff_roster (htx_code, staff_ref, name) VALUES (${HTX}, 'E2', 'Mai') ON CONFLICT DO NOTHING`
    const id = await insertProposal({ title_vi: 'Giao lại', due_date: '2026-12-06', assignee_ref: 'E2', source: { kind: 'x' } })
    expect(await tasks.createFromApproval(newTask(id, { assigneeKind: 'roster', assigneeRef: 'E2', assigneeName: 'Mai' }))).toBe('created')
    expect(JSON.stringify(await sync.tasks(HTX))).toContain(id)
    const row = { id: await rowIdOf(id) }
    await tasks.reassign(HTX, row.id, { kind: 'user', ref: 'u5', name: 'Hà' }, 'user:m1')
    expect(JSON.stringify(await sync.tasks(HTX))).not.toContain(id)
    await syncRepo.acknowledge(HTX, id, 'task-88')
    expect(await taskOf(id)).toMatchObject({ status: 'open', external_ref: null })
  })

  it('the owner guard sits in the UPDATE: a row that is not the web user\'s gives 403, never success', async () => {
    const id = await insertProposal({ title_vi: 'Guard', due_date: '2026-12-05', assignee_ref: 'u1', source: { kind: 'x' } })
    await tasks.createFromApproval(newTask(id, { assigneeKind: 'user', assigneeRef: 'u1', assigneeName: 'Cán bộ' }))
    const row = { id: await rowIdOf(id) }
    expect(await tasks.openCountForUser(HTX, 'u1')).toBeGreaterThanOrEqual(1)
    expect(await tasks.openCountForUser(HTX, 'nobody')).toBe(0)
    await tasks.reassign(HTX, row.id, { kind: 'user', ref: 'u2', name: 'Bình' }, 'user:m1') // changed hands after the caller looked
    await expect(tasks.transition(HTX, row.id, 'in_progress', 'user:u1', 'u1')).rejects.toMatchObject({ name: 'ForbiddenError' })
    await expect(tasks.transition(HTX, row.id, 'done', 'user:u1', 'u1')).rejects.toMatchObject({ name: 'ForbiddenError' })
    expect(await tasks.find(HTX, row.id)).toMatchObject({ status: 'open', assigneeRef: 'u2' })
    expect((await tasks.transition(HTX, row.id, 'in_progress', 'user:u2', 'u2'))?.status).toBe('in_progress')
    expect(await tasks.openCountForUser(HTX, 'u2')).toBe(0) // in progress is not open
    await expect(tasks.transition(HTX, row.id, 'in_progress', 'user:u2', 'u2')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
  })

  async function backfill() {
    const fs = require('fs') as typeof import('fs')
    const path = require('path') as typeof import('path')
    const sql = fs.readFileSync(path.join(process.cwd(), 'prisma/migrations/20261202150000_staff_tasks/migration.sql'), 'utf8')
    await prisma.$executeRawUnsafe(sql)
  }

  it('closes the tasks of a chat the staff closes, the customer opts out of, or that goes idle', async () => {
    const { PostgresCareReplyWriter } = require('@/infrastructure/db/care/PostgresCareReplyWriter')
    const make = async (extra: object = {}) => {
      const session = await sessionRow()
      const id = await insertProposal({ title_vi: 'Đóng', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'care.handoff', session_id: session } })
      await tasks.createFromApproval(newTask(id, { sourceSessionId: session, ...extra }))
      return { session, id }
    }
    const staffClosed = await make()
    expect(await new PostgresCareReplyWriter().close(HTX, staffClosed.session, { id: 'u1', role: 'manager', name: 'Q' })).toBe('ok')
    expect(await taskOf(staffClosed.id)).toMatchObject({ status: 'done', closed_reason: 'source_closed' })

    const opted = await make()
    const [{ external_user_id }] = await prisma.$queryRaw<{ external_user_id: string }[]>`SELECT external_user_id FROM platform.chat_sessions WHERE id = ${opted.session}::uuid`
    expect(await sessions.optOutCustomer(HTX, 'zalo', external_user_id)).toBe(1)
    expect(await taskOf(opted.id)).toMatchObject({ status: 'done', closed_reason: 'source_closed' })

    const idle = await make()
    await prisma.$executeRaw`UPDATE platform.chat_sessions SET status = 'open', handed_off_at = NULL WHERE id = ${idle.session}::uuid`
    expect(await sessions.closeIdleSession(HTX, idle.session, new Date())).toBe(true)
    expect(await taskOf(idle.id)).toMatchObject({ status: 'done', closed_reason: 'source_closed' })
  })

  it('does not count roster tasks whose proposal expired, and cuts a long user name to 80 characters', async () => {
    const live = await insertProposal({ title_vi: 'Sống', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'x' } })
    const dead = await insertProposal({ title_vi: 'Chết', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'x' } }, 'sent_to_staff_app', -1)
    const before = (await tasks.openCountByAssignee(HTX)).get('roster:E1') ?? 0
    await tasks.createFromApproval(newTask(live))
    await tasks.createFromApproval(newTask(dead))
    expect((await tasks.openCountByAssignee(HTX)).get('roster:E1')).toBe(before + 1)
    const userTask = await insertProposal({ title_vi: 'Tên dài', due_date: '2026-12-05', assignee_ref: 'u9', source: { kind: 'x' } }, 'executed')
    await tasks.createFromApproval(newTask(userTask, { assigneeKind: 'user', assigneeRef: 'u9', assigneeName: 'N'.repeat(120) }))
    expect((await taskOf(userTask)).assignee_name).toHaveLength(80)
    expect((await tasks.openCountByAssignee(HTX)).get('user:u9')).toBe(1)
  })

  it('careTaskCandidates applies the four conditions, orders complaints first and keeps to its cooperative', async () => {
    const C = `${HTX}C`
    const clean = async () => {
      await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code IN (${C}, ${C + 'X'})`
      await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code = ${C}`
      await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code IN (${C}, ${C + 'X'})`
    }
    await clean()
    const session = async (htx: string, kind: string, status: string, ageHours: number, reason: string | null, parts: object | null = null) =>
      (await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, handoff_reason, summary_parts, last_message_at)
        VALUES (${htx}, 'zalo', ${`z-${Math.random()}`}, ${kind}, ${status}, now() - ${ageHours} * interval '1 hour', ${reason}, ${parts ? JSON.stringify(parts) : null}::jsonb, now())
        RETURNING id::text AS id`)[0].id
    const topic = 'Giá chè búp tươi tháng này '.repeat(5)
    const older = await session(C, 'cs', 'handed_off', 5, 'needs_human')
    const legacy = await session(C, 'sales', 'handed_off', 9, null, { chu_de: topic, yeu_cau: 'a', trang_thai: 'b', viec_can_lam: 'c' })
    const complaint = await session(C, 'cs', 'handed_off', 1, 'complaint')
    const withTask = await session(C, 'cs', 'handed_off', 2, 'complaint')
    const proposed = await session(C, 'cs', 'handed_off', 3, 'needs_human')
    const approved = await session(C, 'cs', 'handed_off', 3, 'needs_human')
    const executed = await session(C, 'cs', 'handed_off', 3, 'needs_human')
    await session(C, 'intake', 'handed_off', 4, 'needs_human')
    await session(C, 'cs', 'closed', 4, 'needs_human')
    await session(C + 'X', 'cs', 'handed_off', 4, 'complaint')
    const proposal = async (sessionId: string, status: string) =>
      (await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at, subject_ids)
        VALUES (${C}, 'staff', 'staff.task.create', '{}'::jsonb, 'x', '{"rows":[],"sha256":"e"}'::jsonb, 'medium', ${status}, ${`k${Math.random()}`}, now() + interval '1 hour', ARRAY[${'session:' + sessionId}])
        RETURNING id::text AS id`)[0].id
    await proposal(proposed, 'proposed')
    const expiredSession = await session(C, 'cs', 'handed_off', 3, 'needs_human')
    await proposal(expiredSession, 'proposed')
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET expires_at = now() - interval '1 hour' WHERE subject_ids @> ARRAY[${'session:' + expiredSession}]`
    await proposal(approved, 'approved')
    await proposal(executed, 'executed')
    const taskProposal = await proposal(withTask, 'executed')
    await tasks.createFromApproval(newTask(taskProposal, { htxCode: C, sourceSessionId: withTask, assigneeRef: 'E1' }))
    // A live roster task waits for the staff app with its proposal in sent_to_staff_app.
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET status = 'sent_to_staff_app' WHERE id = ${taskProposal}::uuid`
    await prisma.$executeRaw`UPDATE platform.chat_sessions SET assigned_to = 'kc-1' WHERE id = ${older}::uuid`
    await prisma.$executeRaw`INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content) VALUES (${older}::uuid, ${C}, 1, 'staff', 'xin chào')`
    await prisma.$executeRaw`UPDATE platform.chat_messages SET created_at = now() WHERE session_id = ${older}::uuid`

    // A complaint keeps its own rule: an assigned complaint the staff already answered is still a candidate.
    const answeredComplaint = await session(C, 'cs', 'handed_off', 6, 'complaint')
    await prisma.$executeRaw`UPDATE platform.chat_sessions SET assigned_to = 'kc-2' WHERE id = ${answeredComplaint}::uuid`

    const found = await sessions.careTaskCandidates(C, 20)
    // `older` is assigned and answered by the staff: the SQL leaves it out, as the agent would skip it anyway.
    expect(found.map((f) => f.sessionId)).toEqual([answeredComplaint, complaint, legacy, executed, expiredSession])
    expect(found[0]).toMatchObject({ reason: 'complaint', assignedTo: 'kc-2' })
    expect(found[1]).toMatchObject({ reason: 'complaint', channel: 'zalo', staffReplied: false, assignedTo: null, topicVi: '' })
    expect(found[2].reason).toBeNull()
    expect(found[2].topicVi).toBe(topic.slice(0, 80))
    expect(await sessions.careTaskCandidates(C, 2)).toHaveLength(2)
    await clean()
  })

  it('careTaskCandidates is not starved by chats the agent always skips, and a dead roster task does not block its chat', async () => {
    const C = `${HTX}D`
    const clean = async () => {
      await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code = ${C}`
      await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code = ${C}`
      await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code = ${C}`
    }
    await clean()
    const session = async (reason: string, ageHours: number, assigned: string | null = null) =>
      (await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, handoff_reason, assigned_to, last_message_at)
        VALUES (${C}, 'zalo', ${`z-${Math.random()}`}, 'cs', 'handed_off', now() - ${ageHours} * interval '1 hour', ${reason}, ${assigned}, now()) RETURNING id::text AS id`)[0].id
    // 25 older chats the agent skips (assigned, taken over, answered), then the one real candidate.
    for (let i = 0; i < 9; i++) await session('needs_human', 50 + i, 'kc-1')
    for (let i = 0; i < 8; i++) await session('staff_takeover', 40 + i)
    for (let i = 0; i < 8; i++) {
      const id = await session('timeout', 30 + i)
      await prisma.$executeRaw`INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, created_at) VALUES (${id}::uuid, ${C}, 1, 'staff', 'đã trả lời', now())`
    }
    const real = await session('needs_human', 1)
    expect((await sessions.careTaskCandidates(C, 20)).map((f) => f.sessionId)).toEqual([real])

    // A roster task whose proposal expired and was never acknowledged is dead: it must not block the chat forever.
    const deadProposal = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, dedupe_key, expires_at)
      VALUES (${C}, 'staff', 'staff.task.create', '{}'::jsonb, 'x', '{"rows":[],"sha256":"e"}'::jsonb, 'medium', 'sent_to_staff_app', ${`k${Math.random()}`}, now() - interval '1 hour')
      RETURNING id::text AS id`
    await tasks.createFromApproval(newTask(deadProposal[0].id, { htxCode: C, sourceSessionId: real }))
    expect((await sessions.careTaskCandidates(C, 20)).map((f) => f.sessionId)).toEqual([real])
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET expires_at = now() + interval '1 hour' WHERE id = ${deadProposal[0].id}::uuid`
    expect(await sessions.careTaskCandidates(C, 20)).toEqual([])
    await clean()
  })

  it('lists done tasks by finished time, newest first', async () => {
    const C = `${HTX}E`
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code = ${C}`
    const row = async (title: string, due: string, doneAgo: string) =>
      prisma.$executeRaw`
        INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, status, closed_reason, done_at, updated_at, proposal_id)
        VALUES (${C}, ${title}, ${due}::date, 'user', 'u1', 'U', 'care.handoff', 'done', 'done', now() - ${doneAgo}::interval, now() - ${doneAgo}::interval, gen_random_uuid())`
    await row('xa', '2026-01-01', '5 days')
    await row('moi', '2026-12-30', '1 hour') // later due date but finished long ago would sort wrong by due date
    await row('giua', '2026-06-01', '2 days')
    const list = await tasks.list(C, { statuses: ['done'] })
    expect(list.map((t) => t.titleVi)).toEqual(['moi', 'giua', 'xa'])
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code = ${C}`
  })

  describe('acceptance, one open task per subject (WP05-02)', () => {
    // Prisma sends one command per call, so the file is split at the semicolons outside comments and $$ / $tag$ bodies (the DO block and the function hold many).
    const splitSql = (sql: string) => {
      const out: string[] = []
      let start = 0
      let quote: string | null = null
      for (const m of Array.from(sql.matchAll(/\$[A-Za-z0-9_]*\$|--[^\n]*|;/g))) {
        const t = m[0]
        if (quote) quote = t === quote ? null : quote
        else if (t.startsWith('$')) quote = t
        else if (t === ';') {
          out.push(sql.slice(start, m.index! + 1))
          start = m.index! + 1
        }
      }
      return out.filter((x) => x.replace(/--[^\n]*/g, '').trim() !== '')
    }
    // The first test of this file replays the 20261202150000 migration, which puts back the old guard; this migration is the one that adds the branch.
    // Every statement of it is safe to run again after `prisma migrate deploy` (IF NOT EXISTS, a guarded DO block with ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS, CREATE OR REPLACE), so the whole file is replayed.
    beforeAll(async () => {
      const fs = require('fs') as typeof import('fs')
      const path = require('path') as typeof import('path')
      const sql = fs.readFileSync(path.join(process.cwd(), 'prisma/migrations/20261204061000_step_owners_and_task_acceptance/migration.sql'), 'utf8')
      for (const statement of splitSql(sql)) await prisma.$executeRawUnsafe(statement)
    })

    let seq = 0
    const SUBJECT = () => ({ kind: 'settlement_period' as const, id: `per-${HTX}-${++seq}` })
    const stepTask = (proposalId: string, extra: object = {}) =>
      newTask(proposalId, {
        assigneeKind: 'user', assigneeRef: 'a1', assigneeName: 'Kế toán An', sourceKind: 'pilot.S7', stepCode: 'S7', subject: SUBJECT(), needsAcceptance: true, ...extra,
      })
    const stepProposal = () => insertProposal({ title_vi: 'S7', due_date: '2026-12-05', assignee_ref: 'user:a1', source: { kind: 'pilot.S7' } }, 'executed')
    const makeStepTask = async (extra: object = {}) => {
      const proposal = await stepProposal()
      expect(await tasks.createFromApproval(stepTask(proposal, extra))).toBe('created')
      return { proposal, id: await rowIdOf(proposal) }
    }
    const forceDone = (id: string) =>
      prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', closed_reason = 'done', done_at = now() WHERE id = ${id}::uuid`
    const eventsOf = (id: string, op: string) =>
      prisma.$queryRaw<{ actor: string; new_data: Record<string, unknown> }[]>`SELECT actor, new_data FROM audit.events WHERE op = ${op} AND row_id = ${id} ORDER BY id`

    it('the trigger refuses done on a task that needs acceptance until it was submitted, and allows it after', async () => {
      const { id } = await makeStepTask()
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await expect(forceDone(id)).rejects.toThrow(/DX409|needs acceptance/)
      // the repository refuses the plain done too, as the same conflict the other forbidden moves give
      await expect(tasks.transition(HTX, id, 'done', 'user:m1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'in_progress', submittedAt: null, needsAcceptance: true, stepCode: 'S7' })
      const submitted = await tasks.submit(HTX, id, 'a1', 'Khớp sổ giấy', 'user:a1')
      expect(submitted).toMatchObject({ status: 'in_progress', outcomeVi: 'Khớp sổ giấy' })
      expect(submitted?.submittedAt).toBeInstanceOf(Date)
      await expect(forceDone(id)).resolves.toBe(1)
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'done' })
    })

    it('a task of the same shape that needs no acceptance still finishes as before', async () => {
      const { id } = await makeStepTask({ stepCode: 'S8', needsAcceptance: false })
      expect((await tasks.transition(HTX, id, 'done', 'user:m1'))?.status).toBe('done')
    })

    it('source_closed is not blocked by the acceptance branch', async () => {
      const session = await sessionRow()
      const { id } = await makeStepTask({ sourceSessionId: session, subject: null })
      expect(await sessions.closeCareSession(HTX, session)).not.toBeNull()
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'done', needsAcceptance: true, submittedAt: null })
      expect((await prisma.$queryRaw<{ closed_reason: string }[]>`SELECT closed_reason FROM platform.staff_tasks WHERE id = ${id}::uuid`)[0].closed_reason).toBe('source_closed')
    })

    it('submit is the assignee alone, accept is not the assignee unless allowed, and each leaves one audit event', async () => {
      const { id } = await makeStepTask()
      // not started: nothing is written
      await expect(tasks.submit(HTX, id, 'a1', null, 'user:a1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await expect(tasks.submit(HTX, id, 'a2', null, 'user:a2')).rejects.toMatchObject({ name: 'ForbiddenError' })
      expect((await tasks.submit(HTX, id, 'a1', null, 'user:a1'))?.outcomeVi).toBeNull()
      await expect(tasks.submit(HTX, id, 'a1', 'again', 'user:a1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' }) // already submitted
      // the assignee cannot accept their own work, whatever the service decided
      await expect(tasks.accept(HTX, id, 'a1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'in_progress' })
      const accepted = await tasks.accept(HTX, id, 'm1')
      expect(accepted).toMatchObject({ status: 'done' })
      expect(accepted?.doneAt).toBeInstanceOf(Date)
      expect(await eventsOf(id, 'staff.task.submitted')).toEqual([{ actor: 'user:a1', new_data: { actor: 'user:a1', task_id: id } }])
      expect(await eventsOf(id, 'staff.task.accepted')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: id } }])
      await expect(tasks.accept(HTX, id, 'm1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' }) // done is final
    })

    it('nobody accepts their own work in the UPDATE itself, a manager submitter included', async () => {
      const { id } = await makeStepTask({ assigneeRef: 'm1', assigneeName: 'Quản lý' })
      await tasks.transition(HTX, id, 'in_progress', 'user:m1', 'm1')
      await tasks.submit(HTX, id, 'm1', 'Tự đối chiếu', 'user:m1')
      await expect(tasks.accept(HTX, id, 'm1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'in_progress', assigneeRef: 'm1' })
      expect((await tasks.accept(HTX, id, 'm2'))?.status).toBe('done')
    })

    it('reject clears the submission, keeps the task in progress, keeps the reason in the audit event and blocks done again', async () => {
      const { id } = await makeStepTask()
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await tasks.submit(HTX, id, 'a1', 'Lần 1', 'user:a1')
      const rejected = await tasks.reject(HTX, id, 'm1', 'Số kg chưa khớp')
      expect(rejected).toMatchObject({ status: 'in_progress', submittedAt: null, outcomeVi: 'Lần 1' })
      expect(await eventsOf(id, 'staff.task.rejected')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: id, reason_vi: 'Số kg chưa khớp' } }])
      await expect(tasks.reject(HTX, id, 'm1', 'again')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' }) // nothing submitted any more
      await expect(forceDone(id)).rejects.toThrow(/DX409|needs acceptance/)
      expect((await tasks.submit(HTX, id, 'a1', 'Lần 2', 'user:a1'))?.outcomeVi).toBe('Lần 2')
    })

    it('reassigning clears the submission, so the new assignee cannot be the acceptor of work another person submitted', async () => {
      // sequence 1: K submits, the task is reassigned to M (the accountable person), M tries to accept
      const first = await makeStepTask({ assigneeRef: 'k1', assigneeName: 'Cán bộ K' })
      await tasks.transition(HTX, first.id, 'in_progress', 'user:k1', 'k1')
      await tasks.submit(HTX, first.id, 'k1', 'K đối chiếu', 'user:k1')
      const moved = await tasks.reassign(HTX, first.id, { kind: 'user', ref: 'm1', name: 'Quản lý' }, 'user:m1')
      expect(moved).toMatchObject({ assigneeRef: 'm1', submittedAt: null, status: 'in_progress' })
      await expect(tasks.accept(HTX, first.id, 'm1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' }) // nothing submitted
      // M can only submit it himself, and then still cannot accept it; another manager can
      await tasks.submit(HTX, first.id, 'm1', 'M tự làm', 'user:m1')
      await expect(tasks.accept(HTX, first.id, 'm1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      expect((await tasks.accept(HTX, first.id, 'm2'))?.status).toBe('done')
      // sequence 2: submitted, reassigned to the accountable person and straight to done by the plain transition
      const second = await makeStepTask({ assigneeRef: 'k1', assigneeName: 'Cán bộ K' })
      await tasks.transition(HTX, second.id, 'in_progress', 'user:k1', 'k1')
      await tasks.submit(HTX, second.id, 'k1', 'K đối chiếu', 'user:k1')
      await tasks.reassign(HTX, second.id, { kind: 'user', ref: 'm1', name: 'Quản lý' }, 'user:m1')
      await expect(tasks.transition(HTX, second.id, 'done', 'user:m1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
      await expect(forceDone(second.id)).rejects.toThrow(/DX409|needs acceptance/)
      expect(await tasks.find(HTX, second.id)).toMatchObject({ status: 'in_progress', assigneeRef: 'm1', submittedAt: null })
    })

    describe('bulk reassignment and the orphan list (WP05-02)', () => {
      const TO = { kind: 'user' as const, ref: 'o9', name: 'Cán bộ mới' }
      const submittedTask = async (assigneeRef: string, extra: object = {}) => {
        const { id } = await makeStepTask({ assigneeRef, assigneeName: 'Người cũ', ...extra })
        await tasks.transition(HTX, id, 'in_progress', `user:${assigneeRef}`, assigneeRef)
        await tasks.submit(HTX, id, assigneeRef, 'Khớp', `user:${assigneeRef}`)
        return id
      }

      it('lists every unfinished task of web users, of one person or of all, and never a done one or another cooperative', async () => {
        const ref = `lst${++seq}`
        const open = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
        const doing = await submittedTask(ref)
        const finished = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
        await tasks.transition(HTX, finished, 'done', `user:${ref}`)
        expect((await tasks.listUnfinishedUserTasks(HTX, ref)).map((t) => t.id).sort()).toEqual([open, doing].sort())
        expect((await tasks.listUnfinishedUserTasks(HTX)).map((t) => t.id)).toEqual(expect.arrayContaining([open, doing]))
        expect((await tasks.listUnfinishedUserTasks(HTX)).map((t) => t.id)).not.toContain(finished)
        expect(await tasks.listUnfinishedUserTasks('OTHER', ref)).toEqual([])
      })

      it('moves every unfinished task of the person in one transaction, clears the submissions the trigger guards, and writes one event each', async () => {
        const ref = `gone${++seq}`
        const plain = (await makeStepTask({ assigneeRef: ref, assigneeName: 'Người cũ', stepCode: 'S8', needsAcceptance: false })).id
        const submitted = await submittedTask(ref)
        const finished = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
        await tasks.transition(HTX, finished, 'done', `user:${ref}`)
        const other = `other${seq}` // fixed before makeStepTask, which advances seq
        const stays = (await makeStepTask({ assigneeRef: other, assigneeName: 'Người khác' })).id
        const moved = await tasks.reassignMany(HTX, ref, [plain, submitted, finished, stays], TO, 'user:m1')
        expect(moved.map((t) => t.id).sort()).toEqual([plain, submitted].sort())
        for (const id of [plain, submitted]) {
          expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: 'o9', assigneeName: 'Cán bộ mới', submittedAt: null })
          expect(await eventsOf(id, 'staff.task.reassigned')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: id } }])
        }
        expect(await tasks.find(HTX, submitted)).toMatchObject({ status: 'in_progress', outcomeVi: 'Khớp' })
        expect(await tasks.find(HTX, finished)).toMatchObject({ status: 'done', assigneeRef: ref })
        expect(await eventsOf(finished, 'staff.task.reassigned')).toEqual([])
        expect(await eventsOf(stays, 'staff.task.reassigned')).toEqual([])
        expect(await tasks.find(HTX, stays)).toMatchObject({ assigneeRef: other })
        // the trigger still refuses a change of hands while submitted: the new assignee submits, then nobody can move it by a plain UPDATE
        await tasks.submit(HTX, submitted, 'o9', 'Làm lại', 'user:o9')
        await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET assignee_ref = 'x1' WHERE id = ${submitted}::uuid`).rejects.toThrow(/DX409|submitted/)
      })

      it('only moves tasks of the named person in this cooperative: another cooperative, or a task that changed hands, is left alone', async () => {
        const ref = `own${++seq}`
        const mine = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
        const newOwner = `new${seq}` // fixed before makeStepTask, which advances seq
        const handedOver = (await makeStepTask({ assigneeRef: newOwner, stepCode: 'S8', needsAcceptance: false })).id
        expect(await tasks.reassignMany('OTHER', ref, [mine], TO, 'user:m9')).toEqual([])
        expect((await tasks.reassignMany(HTX, ref, [mine, handedOver], TO, 'user:m1')).map((t) => t.id)).toEqual([mine])
        expect(await tasks.find(HTX, handedOver)).toMatchObject({ assigneeRef: newOwner })
        expect(await tasks.reassignMany(HTX, ref, [], TO, 'user:m1')).toEqual([])
      })

      it('all or nothing: when the database refuses one task, none of the others moves and no event is written', async () => {
        const ref = `atom${++seq}`
        const first = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
        const second = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false, titleVi: 'boom' })).id
        // A test-only trigger that refuses the second task, as the staff_tasks guard would refuse a forbidden change of hands.
        await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION platform.t_bulk_boom() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN
            IF NEW.title_vi = 'boom' AND NEW.assignee_ref <> OLD.assignee_ref THEN RAISE EXCEPTION 'DX409 boom' USING ERRCODE = 'DX409'; END IF;
            RETURN NEW;
          END $f$`)
        await prisma.$executeRawUnsafe('CREATE TRIGGER t_bulk_boom BEFORE UPDATE ON platform.staff_tasks FOR EACH ROW EXECUTE FUNCTION platform.t_bulk_boom()')
        try {
          await expect(tasks.reassignMany(HTX, ref, [first, second], TO, 'user:m1')).rejects.toMatchObject({ code: 'STAFF_TASK_TRANSITION' })
        } finally {
          await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS t_bulk_boom ON platform.staff_tasks')
          await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS platform.t_bulk_boom()')
        }
        for (const id of [first, second]) {
          expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: ref })
          expect(await eventsOf(id, 'staff.task.reassigned')).toEqual([])
        }
      })

      // WP05-04: the reason code is the only evidence of a handover in the audit log; the outcome is the evidence of a completion.
      describe('evidence on handover and completion (WP05-04)', () => {
        const members = [
          { ref: 'user:a9', name: 'Kế toán mới', role: 'accountant' as const },
          { ref: 'user:m1', name: 'Trưởng', role: 'manager' as const },
          // an active member whose role cannot hold a pilot step S7 (an accountant's step)
          { ref: 'user:o9', name: 'Cán bộ', role: 'officer' as const },
        ]
        // the row-level audit events of a task (trigger dxos_audit_row): what the log says about the row itself
        const rowEventsOf = (id: string) =>
          prisma.$queryRaw<{ op: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }[]>`
            SELECT op, old_data, new_data FROM audit.events WHERE table_name = 'staff_tasks' AND row_id = ${id} ORDER BY id`
        const service = () => {
          const { StaffTaskService } = require('@/application/agent/staff/StaffTaskService')
          const directory = { usersStrict: async () => members, usersStrictWithRoles: async (_htx: string, roles: string[]) => members.filter((m) => roles.includes(m.role)) }
          return new StaffTaskService(tasks, directory, { resolve: async () => ({ userIds: ['m1'], degraded: false }) })
        }
        const manager = { userId: 'm1', role: 'manager' as const, htxCode: HTX }

        it('one reassignment writes its reason code in the same event and no free text; without a reason the event is as before', async () => {
          const ref = `rsn${++seq}`
          const a = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
          const b = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
          await tasks.reassign(HTX, a, TO, 'user:m1', 'workload')
          await tasks.reassign(HTX, b, TO, 'user:m1')
          expect(await eventsOf(a, 'staff.task.reassigned')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: a, reason_code: 'workload' } }])
          expect(await eventsOf(b, 'staff.task.reassigned')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: b } }])
          // no free text anywhere in the log for this task: the web event holds ids and the code, the row-level events hold no outcome text
          for (const id of [a, b]) {
            for (const e of await rowEventsOf(id)) {
              for (const side of [e.old_data, e.new_data]) expect(side?.outcome_vi ?? null).toBeNull()
            }
          }
        })

        it('a bulk handover writes one event per task, each with the reason code', async () => {
          const ref = `blk${++seq}`
          const ids = [(await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id, await submittedTask(ref)]
          const moved = await tasks.reassignMany(HTX, ref, ids, TO, 'user:m1', 'left_cooperative')
          expect(moved).toHaveLength(2)
          for (const id of ids) expect(await eventsOf(id, 'staff.task.reassigned')).toEqual([{ actor: 'user:m1', new_data: { actor: 'user:m1', task_id: id, reason_code: 'left_cooperative' } }])
        })

        it('the outcome text is masked in the row-level audit event while the task row keeps it', async () => {
          const ref = `red${++seq}`
          const id = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
          await tasks.transition(HTX, id, 'done', `user:${ref}`, ref, 'Khách Nguyễn Văn A đã nhận lại tiền')
          expect(await tasks.find(HTX, id)).toMatchObject({ outcomeVi: 'Khách Nguyễn Văn A đã nhận lại tiền' })
          const update = (await rowEventsOf(id)).filter((e) => e.op === 'UPDATE').pop()
          expect(update?.new_data?.outcome_vi).toBe('<redacted>')
          expect(JSON.stringify(await rowEventsOf(id))).not.toContain('Nguyễn')
          // every other column of the event is still there
          expect(update?.new_data).toMatchObject({ status: 'done', id })
        })

        it('done with an outcome stores it; done without one keeps what the column held', async () => {
          const ref = `out${++seq}`
          const withOutcome = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
          const without = (await makeStepTask({ assigneeRef: ref, stepCode: 'S8', needsAcceptance: false })).id
          expect(await tasks.transition(HTX, withOutcome, 'done', `user:${ref}`, ref, 'Đã đối chiếu xong')).toMatchObject({ status: 'done', outcomeVi: 'Đã đối chiếu xong' })
          expect(await tasks.transition(HTX, without, 'done', `user:${ref}`, ref)).toMatchObject({ status: 'done', outcomeVi: null })
        })

        it('no orphan after a handover: a non-member is refused with 0 rows changed, and a bulk handover leaves nothing with the leaver', async () => {
          const ref = `leave${++seq}`
          // pilot step S7: an accountant holds it, a manager accepts it
          const ids = [(await makeStepTask({ assigneeRef: ref })).id, (await makeStepTask({ assigneeRef: ref })).id, await submittedTask(ref)]
          await expect(service().reassign(manager, ids[0], 'user:ghost', 'absence')).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
          await expect(service().reassignBulk(manager, `user:${ref}`, 'user:ghost', 'absence')).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
          for (const id of ids) expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: ref })
          const result = await service().reassignBulk(manager, `user:${ref}`, 'user:a9', 'left_cooperative')
          expect(result.not_moved).toEqual([])
          expect(await tasks.listUnfinishedUserTasks(HTX, ref)).toEqual([])
          for (const id of ids) expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: 'a9' })
        })

        it('an active member whose role cannot hold the step is refused, alone and in bulk, with the task left where it was', async () => {
          const ref = `role${++seq}`
          const again = (await makeStepTask({ assigneeRef: ref })).id // S7: only an accountant holds it; o9 is an active officer of the directory
          await expect(service().reassign(manager, again, 'user:o9', 'role_change')).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
          const result = await service().reassignBulk(manager, `user:${ref}`, 'user:o9', 'role_change')
          expect(result.moved).toEqual([])
          expect(result.not_moved).toEqual([{ task_id: again, title_vi: expect.any(String), reason: 'ROLE_CANNOT_HOLD' }])
          expect(await tasks.find(HTX, again)).toMatchObject({ assigneeRef: ref })
        })

        it('a person who is not an active member is refused with 0 rows changed', async () => {
          const ref = `ghost${++seq}`
          const id = (await makeStepTask({ assigneeRef: ref })).id
          await expect(service().reassign(manager, id, 'user:nobody', 'absence')).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
          await expect(service().reassignBulk(manager, `user:${ref}`, 'user:nobody', 'absence')).rejects.toMatchObject({ code: 'INVALID_ASSIGNEE' })
          expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: ref })
          expect(await eventsOf(id, 'staff.task.reassigned')).toEqual([])
        })
      })
    })

    it('the trigger refuses an assignee change while the task is submitted, whoever writes it', async () => {
      const { id } = await makeStepTask()
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await tasks.submit(HTX, id, 'a1', 'Khớp', 'user:a1')
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET assignee_ref = 'm1' WHERE id = ${id}::uuid`).rejects.toThrow(/DX409|submitted/)
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET assignee_kind = 'roster' WHERE id = ${id}::uuid`).rejects.toThrow(/DX409|submitted/)
      expect(await tasks.find(HTX, id)).toMatchObject({ assigneeRef: 'a1', submittedAt: expect.any(Date) })
      // the honest path: A1 submits, M accepts, the assignee never changed
      expect((await tasks.accept(HTX, id, 'm1'))?.status).toBe('done')
    })

    it('needs_acceptance cannot be switched by an UPDATE, and the done guard reads the old value', async () => {
      const { id } = await makeStepTask()
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET needs_acceptance = false WHERE id = ${id}::uuid`).rejects.toThrow(/DX409|needs acceptance/)
      // turning the flag off in the same statement as done does not skip the acceptance
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET needs_acceptance = false, status = 'done', closed_reason = 'done', done_at = now() WHERE id = ${id}::uuid`).rejects.toThrow(/DX409/)
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET needs_acceptance = true WHERE id = ${(await makeStepTask({ stepCode: 'S8', needsAcceptance: false })).id}::uuid`).rejects.toThrow(/DX409|needs acceptance/)
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'in_progress', needsAcceptance: true })
    })

    it('another cooperative finds nothing: submit, accept, reject and the list leave the task alone', async () => {
      const { id } = await makeStepTask()
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await tasks.submit(HTX, id, 'a1', null, 'user:a1')
      expect(await tasks.accept('OTHER', id, 'm9')).toBeNull()
      expect(await tasks.reject('OTHER', id, 'm9', 'x')).toBeNull()
      expect(await tasks.submit('OTHER', id, 'a1', null, 'user:a1')).toBeNull()
      expect(await tasks.find('OTHER', id)).toBeNull()
      expect(await tasks.find(HTX, id)).toMatchObject({ status: 'in_progress' })
      expect((await tasks.list(HTX, { statuses: ['in_progress'], awaitingAcceptance: true })).map((t) => t.id)).toContain(id)
      expect((await tasks.list(HTX, { statuses: ['open'], awaitingAcceptance: true })).map((t) => t.id)).not.toContain(id)
      expect((await tasks.list('OTHER', { statuses: ['in_progress'], awaitingAcceptance: true })).map((t) => t.id)).not.toContain(id)
    })

    it('two concurrent creations for one subject leave one open task and the second answers duplicate_subject', async () => {
      const subject = SUBJECT()
      const p1 = await stepProposal()
      const p2 = await stepProposal()
      const outcomes = await Promise.all([tasks.createFromApproval(stepTask(p1, { subject })), tasks.createFromApproval(stepTask(p2, { subject }))])
      expect([...outcomes].sort()).toEqual(['created', 'duplicate_subject'])
      const count = async () =>
        (await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM platform.staff_tasks WHERE htx_code = ${HTX} AND subject_id = ${subject.id} AND status <> 'done'`)[0].n
      expect(await count()).toBe(1)
      // the loser wrote nothing, and repeating the winner's proposal is the same no-op as before
      const winner = outcomes[0] === 'created' ? p1 : p2
      expect(await tasks.createFromApproval(stepTask(winner, { subject }))).toBe('created')
      expect(await count()).toBe(1)
      expect(await tasks.hasOpenTaskForSubject(HTX, 'S7', subject)).toBe(true)
      expect(await tasks.hasOpenTaskForSubject(HTX, 'S8', subject)).toBe(false)
      expect(await tasks.hasOpenTaskForSubject('OTHER', 'S7', subject)).toBe(false)
    })

    it('a second task for the same subject is allowed once the first is done, and for another step or cooperative at any time', async () => {
      const subject = SUBJECT()
      const first = await stepProposal()
      expect(await tasks.createFromApproval(stepTask(first, { subject }))).toBe('created')
      const second = await stepProposal()
      expect(await tasks.createFromApproval(stepTask(second, { subject }))).toBe('duplicate_subject')
      expect(await tasks.createFromApproval(stepTask(second, { subject, stepCode: 'S8', needsAcceptance: false }))).toBe('created') // another step
      const id = await rowIdOf(first)
      await tasks.transition(HTX, id, 'in_progress', 'user:a1', 'a1')
      await tasks.submit(HTX, id, 'a1', null, 'user:a1')
      await tasks.accept(HTX, id, 'm1')
      const third = await stepProposal()
      expect(await tasks.createFromApproval(stepTask(third, { subject }))).toBe('created')
      const other = await stepProposal()
      expect(await tasks.createFromApproval(stepTask(other, { subject, htxCode: `${HTX}Z` }))).toBe('created')
      await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code = ${`${HTX}Z`}`
    })

    it('a task without a subject is written as before, and the table refuses a subject without a step', async () => {
      const proposal = await insertProposal({ title_vi: 'Cũ', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'x' } })
      expect(await tasks.createFromApproval(newTask(proposal))).toBe('created')
      expect(await tasks.createFromApproval(newTask(proposal))).toBe('created') // a replay
      expect(await tasks.find(HTX, await rowIdOf(proposal))).toMatchObject({ stepCode: null, subjectKind: null, subjectId: null, needsAcceptance: false, submittedAt: null, goalKey: null })
      const other = await insertProposal({ title_vi: 'Sai', due_date: '2026-12-05', assignee_ref: 'E1', source: { kind: 'x' } })
      await expect(tasks.createFromApproval(newTask(other, { subject: SUBJECT() }))).rejects.toThrow()
    })

    it('data_status is kept as given, stays null when not given, and the table refuses any other value', async () => {
      const { id } = await makeStepTask({ dataStatus: 'synthetic' })
      expect(await tasks.find(HTX, id)).toMatchObject({ dataStatus: 'synthetic' })
      const plain = await makeStepTask()
      expect(await tasks.find(HTX, plain.id)).toMatchObject({ dataStatus: null })
      await expect(prisma.$executeRaw`UPDATE platform.staff_tasks SET data_status = 'verified' WHERE id = ${id}::uuid`).rejects.toThrow()
    })

    it('core.step_owners: one row per cooperative and step, a backup that differs, and a real cooperative', async () => {
      const profile = `own-${HTX}`
      await prisma.$executeRaw`INSERT INTO core.htx_profiles (id, name, address, htx_code, updated_at) VALUES (${profile}, 'HTX owners', 'x', ${`${HTX}O`}, now()) ON CONFLICT DO NOTHING`
      const insert = (id: string, step: string, accountable: string, backup: string | null) =>
        prisma.$executeRaw`INSERT INTO core.step_owners (id, htx_profile_id, step_code, accountable_user_id, backup_user_id, updated_at)
                           VALUES (${id}, ${profile}, ${step}, ${accountable}, ${backup}, now())`
      try {
        await insert(`so1-${HTX}`, 'S7', 'm1', 'm2')
        const { PostgresStepOwnerRepository } = require('@/infrastructure/db/agent/PostgresStepOwnerRepository')
        const owners = new PostgresStepOwnerRepository()
        expect(await owners.find(`${HTX}O`, 'S7')).toEqual({ step: 'S7', accountableUserId: 'm1', backupUserId: 'm2' })
        expect(await owners.find(HTX, 'S7')).toBeNull() // another cooperative
        expect(await owners.find(`${HTX}O`, 'S8')).toBeNull()
        await expect(insert(`so2-${HTX}`, 'S7', 'm3', null)).rejects.toThrow() // one row per cooperative and step
        await expect(insert(`so3-${HTX}`, 'S8', 'm1', 'm1')).rejects.toThrow() // backup differs
        await expect(insert(`so4-${HTX}`, 'S11', 'm1', null)).rejects.toThrow() // a pilot step
        await expect(prisma.$executeRaw`INSERT INTO core.step_owners (id, htx_profile_id, step_code, accountable_user_id, updated_at)
                                       VALUES (${`so5-${HTX}`}, 'no-such-profile', 'S7', 'm1', now())`).rejects.toThrow() // a real cooperative
      } finally {
        await prisma.$executeRaw`DELETE FROM core.step_owners WHERE htx_profile_id = ${profile}`
        await prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ${profile}`
      }
    })

    it('core.step_owners upsert: DB defaults fill id and updated_at, a second call updates in place, another cooperative is untouched', async () => {
      const profile = `ups-${HTX}`
      const code = `${HTX}U`
      await prisma.$executeRaw`INSERT INTO core.htx_profiles (id, name, address, htx_code, updated_at) VALUES (${profile}, 'HTX upsert', 'x', ${code}, now()) ON CONFLICT DO NOTHING`
      try {
        const { PostgresStepOwnerRepository } = require('@/infrastructure/db/agent/PostgresStepOwnerRepository')
        const owners = new PostgresStepOwnerRepository()
        expect(await owners.upsert(code, 'S7', 'm1', 'm2', 'user:m1')).toEqual({ step: 'S7', accountableUserId: 'm1', backupUserId: 'm2' })
        expect(await owners.upsert(code, 'S7', 'm2', null, 'user:m1')).toEqual({ step: 'S7', accountableUserId: 'm2', backupUserId: null })
        expect(await owners.upsert('NO-SUCH-HTX', 'S7', 'm1', null, 'user:m1')).toBeNull()
        const rows = await prisma.$queryRaw<{ id: string; updated_at: Date }[]>`SELECT id, updated_at FROM core.step_owners WHERE htx_profile_id = ${profile}`
        expect(rows).toHaveLength(1)
        expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/)
        expect(rows[0].updated_at).toBeInstanceOf(Date)
        expect(await owners.list(code)).toEqual([{ step: 'S7', accountableUserId: 'm2', backupUserId: null }])
        expect(await owners.list(HTX)).toEqual([])
        await expect(owners.upsert(code, 'S7', 'm1', 'm1', 'user:m1')).rejects.toThrow() // backup equal to owner is refused by the CHECK
      } finally {
        await prisma.$executeRaw`DELETE FROM core.step_owners WHERE htx_profile_id = ${profile}`
        await prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ${profile}`
      }
    })

    it('subjectBelongsToHtx checks the cooperative of a settlement period by its code', async () => {
      const profile = `prof-${HTX}`
      const period = `per-real-${HTX}`
      await prisma.$executeRaw`
        INSERT INTO core.htx_profiles (id, name, address, htx_code, updated_at) VALUES (${profile}, 'HTX thử', 'x', ${HTX}, now()) ON CONFLICT DO NOTHING`
      await prisma.$executeRaw`
        INSERT INTO app_tea.settlement_periods (id, htx_profile_id, code, date_from, date_to, created_by_id)
        VALUES (${period}, ${profile}, ${`${HTX}-QT-20261231`}, '2026-12-01', '2026-12-31', 'm1') ON CONFLICT DO NOTHING`
      try {
        expect(await tasks.subjectBelongsToHtx(HTX, { kind: 'settlement_period', id: period })).toBe(true)
        expect(await tasks.subjectBelongsToHtx('OTHER', { kind: 'settlement_period', id: period })).toBe(false)
        expect(await tasks.subjectBelongsToHtx(HTX, { kind: 'settlement_period', id: 'missing' })).toBe(false)
        expect(await tasks.subjectBelongsToHtx(HTX, { kind: 'fresh_leaf_ticket', id: period })).toBe(false)
        expect(await tasks.subjectBelongsToHtx(HTX, { kind: 'member_settlement', id: period })).toBe(false)
      } finally {
        await prisma.$executeRaw`DELETE FROM app_tea.settlement_periods WHERE id = ${period}`
        await prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ${profile}`
      }
    })
  })
})

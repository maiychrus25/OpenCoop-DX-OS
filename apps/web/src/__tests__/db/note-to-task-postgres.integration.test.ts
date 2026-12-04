/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when NOTE_TO_TASK_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   NOTE_TO_TASK_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/note-to-task-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code; the rows it adds are removed at the end.
// It drives the real use cases (create proposal, decide proposal) against the real tables: only the session is stood in for by a Tenant.

export {}

const url = process.env.NOTE_TO_TASK_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('NOTE_TO_TASK_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('a quick note becomes the owner\'s task on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let quickNotes: import('@/application/notes/QuickNoteService').QuickNoteService
  let convert: () => import('@/application/notes/ConvertNoteToTaskUseCase').ConvertNoteToTaskUseCase
  let tasks: import('@/infrastructure/db/agent/PostgresStaffTaskRepository').PostgresStaffTaskRepository
  type Tenant = import('@/lib/api/tenant').Tenant
  type Owner = import('@/application/notes/QuickNoteService').NoteOwner

  const PREFIX = `NT${String(Date.now()).slice(-5)}`
  let n = 0
  const newHtx = () => `${PREFIX}${++n}`
  const tenantOf = (htxCode: string, userId = 'user-a', role: Tenant['role'] = 'manager'): Tenant => ({ userId, role, htxCode, htxProfileId: 'unused', userName: `Tên ${userId}` })
  const ownerOf = (t: Tenant): Owner => ({ htxCode: t.htxCode, userId: t.userId, role: t.role as Owner['role'] })
  const body = { title_vi: 'Gọi khách hàng', priority: 'must' as const, due_date: '2099-01-01', done_when_vi: 'Khách đã xác nhận đơn' }

  const newNote = (t: Tenant, content = 'nội dung riêng của ghi chú') => quickNotes.create(ownerOf(t), { content })
  const run = (t: Tenant, noteId: string, input = body) => convert().execute(t, ownerOf(t), noteId, input)
  const taskRows = (htx: string) =>
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT id::text AS id, assignee_kind, assignee_ref, title_vi, note_vi, source_kind, source_id, priority, data_status, needs_acceptance, status,
             goal_key, step_code, subject_kind, proposal_id::text AS proposal_id
      FROM platform.staff_tasks WHERE htx_code = ${htx}`
  const proposalRows = (htx: string) =>
    prisma.$queryRaw<{ id: string; kind: string; origin: string; status: string; requested_by: string | null }[]>`
      SELECT id::text AS id, kind, origin, status, requested_by FROM platform.agent_proposals WHERE htx_code = ${htx}`
  const eventsOf = (table: string | null, rowId: string) =>
    prisma.$queryRaw<{ op: string; actor: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }[]>`
      SELECT op, actor, old_data, new_data FROM audit.events WHERE table_name IS NOT DISTINCT FROM ${table} AND row_id = ${rowId} ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    process.env.DXOS_QUICK_NOTES = '1'
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { QuickNoteService } = require('@/application/notes/QuickNoteService')
    const { PostgresQuickNoteRepository } = require('@/infrastructure/db/notes/PostgresQuickNoteRepository')
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    ;({ convertNoteToTask: convert } = require('@/application/notes/note-to-task-services'))
    quickNotes = new QuickNoteService(new PostgresQuickNoteRepository())
    tasks = new PostgresStaffTaskRepository()
  })

  afterAll(async () => {
    const like = `${PREFIX}%`
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.user_quick_notes WHERE htx_code LIKE ${like}`
    await prisma.$disconnect()
    delete process.env.DXOS_QUICK_NOTES
  })

  it('one convert makes one approved user-origin proposal, one task for the owner, and links the note', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    const answer = await run(t, note.id)

    expect(answer.created).toBe(true)
    const proposals = await proposalRows(t.htxCode)
    expect(proposals).toEqual([{ id: expect.any(String), kind: 'staff.task.self', origin: 'user', status: 'executed', requested_by: 'user-a' }])
    const rows = await taskRows(t.htxCode)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      assignee_kind: 'user', assignee_ref: 'user-a', title_vi: 'Gọi khách hàng', note_vi: 'Khách đã xác nhận đơn', source_kind: 'workspace.note',
      source_id: `note:${note.id}`, priority: 'must', data_status: 'real', needs_acceptance: false, status: 'open',
      goal_key: null, step_code: null, subject_kind: null, proposal_id: proposals[0].id,
    })
    expect(answer.task.id).toBe(rows[0].id)
    expect(answer.note).toMatchObject({ triageState: 'converted', linkedTaskId: rows[0].id })
    // The note's content is never copied into the task.
    expect(JSON.stringify(rows)).not.toContain('nội dung riêng')
  })

  it('a second convert of a converted note answers with the same task and writes nothing', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    const first = await run(t, note.id)
    const second = await run(t, note.id)
    expect(second.created).toBe(false)
    expect(second.task.id).toBe(first.task.id)
    expect(await taskRows(t.htxCode)).toHaveLength(1)
    expect(await proposalRows(t.htxCode)).toHaveLength(1)
  })

  it('two converts at the same moment give one task, and both answers name it', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    const answers = await Promise.all([run(t, note.id), run(t, note.id)])
    expect(answers[0].task.id).toBe(answers[1].task.id)
    expect(answers.filter((a) => a.created)).toHaveLength(1)
    expect(await taskRows(t.htxCode)).toHaveLength(1)
    // Whatever the loser's proposal became, no second task and no proposal left open.
    expect((await proposalRows(t.htxCode)).filter((p) => ['proposed', 'approved'].includes(p.status))).toEqual([])
    expect((await quickNotes.list(ownerOf(t), {}))[0]).toMatchObject({ triageState: 'converted', linkedTaskId: answers[0].task.id })
  })

  it('five converts at the same moment still give one task', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => run(t, note.id)))
    expect(new Set(answers.map((a) => a.task.id)).size).toBe(1)
    expect(await taskRows(t.htxCode)).toHaveLength(1)
  })

  it('a retry that finds the task but an unlinked note links it and writes no second task', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    // The state a crashed earlier try could leave under the old two-step write: the task exists, the note was not updated.
    await prisma.$executeRaw`
      INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, source_id, proposal_id)
      VALUES (${t.htxCode}, 'Việc cũ', '2099-01-01', 'user', 'user-a', 'Tên', 'workspace.note', ${`note:${note.id}`}, gen_random_uuid())`
    const answer = await run(t, note.id)
    expect(answer.created).toBe(false)
    expect(answer.note).toMatchObject({ triageState: 'converted', linkedTaskId: answer.task.id })
    expect(await taskRows(t.htxCode)).toHaveLength(1)
    expect(answer.task.titleVi).toBe('Việc cũ')
  })

  it('refuses a second task for one note in the same cooperative at the index, and allows the same source id in another cooperative', async () => {
    const htxOne = newHtx()
    const htxTwo = newHtx()
    const insert = (htx: string) => prisma.$executeRaw`
      INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, source_id, proposal_id)
      VALUES (${htx}, 'x', '2099-01-01', 'user', 'user-a', 'Tên', 'workspace.note', 'note:shared', gen_random_uuid())`
    await insert(htxOne)
    await expect(insert(htxOne)).rejects.toThrow(/23505|staff_tasks_one_per_source/)
    await insert(htxTwo)
    // A task with no source id (every task before this change) is not limited.
    await prisma.$executeRaw`
      INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, proposal_id)
      VALUES (${htxOne}, 'a', '2099-01-01', 'user', 'u', 'T', 'workspace.note', gen_random_uuid()), (${htxOne}, 'b', '2099-01-01', 'user', 'u', 'T', 'workspace.note', gen_random_uuid())`
  })

  it('refuses a priority or a source id outside the limits', async () => {
    const htx = newHtx()
    const insert = (priority: string | null, sourceId: string | null) => prisma.$executeRaw`
      INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, source_id, priority, proposal_id)
      VALUES (${htx}, 'x', '2099-01-01', 'user', 'u', 'T', 'workspace.note', ${sourceId}, ${priority}, gen_random_uuid())`
    await expect(insert('urgent', null)).rejects.toThrow(/23514/)
    await expect(insert(null, '')).rejects.toThrow(/23514/)
    await expect(insert(null, 'n'.repeat(81))).rejects.toThrow(/23514/)
    await insert('wont', 'n'.repeat(80))
  })

  it('another cooperative, another user and another role cannot convert the note: 404 with nothing written', async () => {
    const a = tenantOf(newHtx())
    const note = await newNote(a)
    const attackers = [tenantOf(newHtx(), 'user-a'), tenantOf(a.htxCode, 'user-b'), tenantOf(a.htxCode, 'user-a', 'officer')]
    for (const attacker of attackers) {
      await expect(run(attacker, note.id)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await taskRows(attacker.htxCode)).toEqual([])
      expect(await proposalRows(attacker.htxCode)).toEqual([])
    }
    expect((await quickNotes.list(ownerOf(a), {}))[0]).toMatchObject({ triageState: 'inbox', linkedTaskId: null })
  })

  it('an archived note answers 422 and makes no proposal', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    await quickNotes.archive(ownerOf(t), note.id)
    await expect(run(t, note.id)).rejects.toMatchObject({ code: 'NOTE_ARCHIVED' })
    expect(await proposalRows(t.htxCode)).toEqual([])
    expect(await taskRows(t.htxCode)).toEqual([])
  })

  it('a note that is archived between the read and the write is refused by the writing transaction and no task appears', async () => {
    const { PostgresNoteTaskRepository } = require('@/infrastructure/db/notes/PostgresNoteTaskRepository')
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    await quickNotes.archive(ownerOf(t), note.id)
    const outcome = await new PostgresNoteTaskRepository().createFromNote({
      htxCode: t.htxCode, userId: t.userId, role: t.role, noteId: note.id, proposalId: '00000000-0000-4000-8000-000000000001', titleVi: 'x', doneWhenVi: 'y',
      priority: 'must', dueDate: '2099-01-01', assigneeName: 'T',
    })
    expect(outcome).toEqual({ outcome: 'note_archived' })
    expect(await taskRows(t.htxCode)).toEqual([])
  })

  it('the task takes the data status of the note', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t)
    await prisma.$executeRaw`UPDATE platform.user_quick_notes SET data_status = 'synthetic' WHERE id = ${note.id}::uuid`
    await run(t, note.id)
    expect((await taskRows(t.htxCode))[0].data_status).toBe('synthetic')
  })

  it('audits the proposal and the task with the person as actor, and keeps the note content masked', async () => {
    const t = tenantOf(newHtx())
    const note = await newNote(t, 'nội dung tuyệt mật của ghi chú')
    const answer = await run(t, note.id)
    const [proposal] = await proposalRows(t.htxCode)

    const proposalEvents = await eventsOf(null, proposal.id)
    expect(proposalEvents.map((e) => e.op)).toEqual(expect.arrayContaining(['agent.proposal.created', 'agent.proposal.approved', 'agent.proposal.executed']))
    for (const event of proposalEvents) expect(event.actor).toBe('user:user-a')

    const taskEvents = await eventsOf('staff_tasks', answer.task.id)
    expect(taskEvents.map((e) => e.op)).toContain('INSERT')
    for (const event of taskEvents) expect(event.actor).toBe('user:user-a')

    const noteEvents = await eventsOf('user_quick_notes', note.id)
    expect(noteEvents.map((e) => e.op)).toEqual(['INSERT', 'UPDATE'])
    expect(noteEvents[1].actor).toBe('user:user-a')
    expect(noteEvents[1].new_data).toMatchObject({ content: '<redacted>', triage_state: 'converted', linked_task_id: answer.task.id })
    // The content appears nowhere in the audit rows of the note, the task or the proposal.
    expect(JSON.stringify([proposalEvents, taskEvents, noteEvents])).not.toContain('tuyệt mật')
  })

  it('a conversion moves no AI number: the decision counts, the HPDI proposal counts and the waits read the same before and after', async () => {
    const t = tenantOf(newHtx())
    const profile = await prisma.htxProfile.create({ data: { name: 'HTX note to task', address: 'x', crop_types: [], htx_code: t.htxCode } })
    try {
      // One agent proposal decided two days ago, so every reader has something to count and a wait to take the median of.
      await prisma.$executeRaw`
        INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, origin, dedupe_key, expires_at, created_at,
                                              decided_at, decision_channel, execution_status, executed_at)
        VALUES (${t.htxCode}, 'field-watch', 'notification.households', '{}'::jsonb, 'r', '{}'::jsonb, 'low', 'executed', 'agent', ${`d-${t.htxCode}`},
                now() + interval '1 day', now() - interval '3 days', now() - interval '2 days', 'web', 'executed_ok', now() - interval '2 days')`
      const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
      const { PrismaHpdiSource } = require('@/infrastructure/db/hpdi/PrismaHpdiSource')
      const { PrismaImprovementStatsReader } = require('@/infrastructure/db/agent/PrismaImprovementStatsReader')
      const from = new Date(Date.now() - 10 * 24 * 3600 * 1000)
      const to = new Date(Date.now() + 24 * 3600 * 1000)
      const read = async () => {
        const source = new PrismaMetricSource()
        const stats = new PrismaImprovementStatsReader()
        const hpdi = await new PrismaHpdiSource().load(profile.id, t.htxCode, new Date())
        return {
          human: await source.humanDecisions(profile.id, from, to),
          agent: await source.agentDecisions(profile.id, from, to),
          executions: await source.agentExecutions(profile.id, from, to),
          hpdi: { decided: hpdi.proposalsDecided30d, approved: hpdi.proposalsApproved30d },
          stats: await stats.proposalStats(t.htxCode, from),
          median: await stats.overallMedianWaitHours(t.htxCode, from),
        }
      }
      const before = await read()
      expect(before.human.decided).toBe(1)
      await run(t, (await newNote(t)).id)
      expect((await proposalRows(t.htxCode)).filter((p) => p.kind === 'staff.task.self')).toHaveLength(1)
      expect(await read()).toEqual(before)
      // The digest count and the Hasura-facing counts of proposals leave the private one out too.
      const { PrismaTelegramRepository } = require('@/infrastructure/db/telegram/PrismaTelegramRepository')
      const counts = await new PrismaTelegramRepository().proposalCounts(t.htxCode, from, to)
      expect(counts.decided).toBe(1)
    } finally {
      await prisma.htxProfile.delete({ where: { id: profile.id } })
    }
  })

  describe('a staff.task.self proposal that is still waiting is private to its requester', () => {
    const makeOpen = async (t: Tenant, noteId: string) => {
      const { CreateProposalUseCase } = require('@/application/agent/CreateProposalUseCase')
      const { PrismaProposalRepository } = require('@/infrastructure/db/agent/PrismaProposalRepository')
      const { evidenceDigest } = require('@/domain/agent/evidence')
      const made = await new CreateProposalUseCase(new PrismaProposalRepository()).execute({
        htxCode: t.htxCode, agent: 'assistant', kind: 'staff.task.self', origin: 'user', requestedBy: t.userId, requestedByName: 'Lan', requesterRole: t.role,
        reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) },
        payload: { note_id: noteId, title_vi: 'Việc', priority: 'must', due_date: '2099-01-01', done_when_vi: 'Xong', assignee_ref: `user:${t.userId}`, assignee_name: 'Lan' },
      })
      return made.id as string
    }
    const statusOf = async (id: string) => (await prisma.$queryRaw<{ status: string }[]>`SELECT status FROM platform.agent_proposals WHERE id = ${id}::uuid`)[0].status

    it('is not listed, not readable and not decidable for a manager, an officer or an accountant of the same cooperative', async () => {
      const { ListProposalsUseCase } = require('@/application/agent/ListProposalsUseCase')
      const { PrismaProposalRepository } = require('@/infrastructure/db/agent/PrismaProposalRepository')
      const { decisionUseCase } = require('@/application/telegram/telegram-services')
      const { BatchDecideProposalsUseCase } = require('@/application/agent/BatchDecideProposalsUseCase')
      const owner = tenantOf(newHtx(), 'user-a', 'manager')
      const note = await newNote(owner)
      const id = await makeOpen(owner, note.id)
      const decide = decisionUseCase()
      for (const other of [tenantOf(owner.htxCode, 'user-b', 'manager'), tenantOf(owner.htxCode, 'user-c', 'officer'), tenantOf(owner.htxCode, 'user-d', 'accountant')]) {
        for (const view of ['open', 'history'] as const) {
          const listed = await new ListProposalsUseCase(new PrismaProposalRepository()).execute(owner.htxCode, { view, role: other.role })
          expect(listed.map((p: { id: string }) => p.id)).not.toContain(id)
        }
        for (const decision of ['approve', 'reject'] as const) {
          await expect(decide.execute({ proposalId: id, tenant: other, userName: 'X', decision, note: 'không', channel: 'web' })).rejects.toMatchObject({ name: 'NotFoundError' })
        }
        const batch = await new BatchDecideProposalsUseCase((input: never) => decide.execute(input), new PrismaProposalRepository()).execute({ ids: [id], decision: 'approve', tenant: other, userName: 'X' })
        expect(batch).toEqual([{ id, outcome: 'not_found' }])
        expect(await statusOf(id)).toBe('proposed')
        expect(await taskRows(owner.htxCode)).toEqual([])
      }
      // The requester's own conversion still works on the very same proposal.
      expect(await decide.execute({ proposalId: id, tenant: owner, userName: 'Lan', decision: 'approve', channel: 'web' })).toMatchObject({ outcome: 'executed' })
      expect(await taskRows(owner.htxCode)).toHaveLength(1)
    })
  })

  it('leaves every older task readable with the new columns null', async () => {
    const htx = newHtx()
    await prisma.$executeRaw`
      INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, proposal_id)
      VALUES (${htx}, 'Việc thường', '2099-01-01', 'user', 'user-a', 'Tên', 'care.handoff', gen_random_uuid())`
    const [row] = await tasks.list(htx, { assigneeUserId: 'user-a', statuses: ['open'] })
    expect(row).toMatchObject({ titleVi: 'Việc thường', priority: null, sourceKind: 'care.handoff' })
    // The guard still lets the usual moves through.
    expect((await tasks.transition(htx, row.id, 'in_progress', 'user:user-a'))?.status).toBe('in_progress')
  })
})

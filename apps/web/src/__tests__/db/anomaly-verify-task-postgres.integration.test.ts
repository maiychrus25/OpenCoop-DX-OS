/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when ANOMALY_VERIFY_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   ANOMALY_VERIFY_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/anomaly-verify-task-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test works in its own new cooperatives; the proposals and tasks it adds are removed
// at the end. It drives the real use cases (create proposal, decide proposal, the hypothesis read) against the real tables: the session is stood in
// for by a Tenant, and the member directory (Keycloak) by a fixed list, because this suite has Postgres and nothing else.

export {}

const mockMembers = jest.fn()
jest.mock('@/application/agent/staff/StaffAssigneeDirectory', () => ({ StaffAssigneeDirectory: jest.fn(() => ({ usersStrictWithRoles: mockMembers })) }))

const url = process.env.ANOMALY_VERIFY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('ANOMALY_VERIFY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('a manager opens a verification task from an anomaly hypothesis on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let verify: () => import('@/application/anomaly/VerifyTaskUseCase').VerifyTaskUseCase
  let actions: import('@/infrastructure/db/anomaly/PostgresVerifyTaskRepository').PostgresVerifyTaskRepository
  type Tenant = import('@/lib/api/tenant').Tenant

  const run = String(Date.now())
  const CODE_SUFFIX = run.slice(-6)
  let counter = 0
  let ticketSeq = 0
  // A window of seven Vietnam days that is always in the past; the due day is computed from the clock when a test runs.
  const WINDOW = { from: '2026-11-20', to: '2026-11-26' }
  const HYPOTHESIS_ID = `ticket.void_rate:${WINDOW.from}..${WINDOW.to}`
  const PRIVATE_REASON = 'lý do riêng của phiếu hủy'
  const PRIVATE_MASTER = 'tên thợ riêng'
  const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10)

  type Coop = { id: string; code: string; householdId: string; parcelId: string; gradeId: string }
  const newCoop = async (): Promise<Coop> => {
    const n = ++counter
    const code = `AV${n}${CODE_SUFFIX}`
    const htx = await prisma.htxProfile.create({ data: { name: `HTX av${n}`, address: 'x', crop_types: [], htx_code: code } })
    const hh = await prisma.household.create({ data: { name: `Hộ av${n}`, phone: `0${n}${run.slice(-8)}`, htx_profile_id: htx.id } })
    const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: 'Búp', sort_order: 1 } })
    const parcel = await prisma.parcel.create({ data: { parcel_code: `AV-${n}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    return { id: htx.id, code, householdId: hh.id, parcelId: parcel.id, gradeId: grade.id }
  }
  /** `valid` good tickets and `voided` voided ones, all weighed inside the window. */
  const tickets = async (coop: Coop, valid: number, voided: number) => {
    for (let i = 0; i < valid + voided; i++) {
      const isVoid = i >= valid
      await prisma.freshLeafTicket.create({
        data: {
          htx_profile_id: coop.id, ticket_no: `AV-${run}-${ticketSeq++}`, household_id: coop.householdId, parcel_id: coop.parcelId, grade_id: coop.gradeId,
          weighed_at: new Date('2026-11-22T03:00:00Z'), gross_kg: '10.0', deduction_pct: '0', net_kg: '10.0', price_vnd_per_kg: 9000, amount_vnd: BigInt(90000),
          status: isVoid ? 'VOIDED' : 'VALID', void_reason: isVoid ? PRIVATE_REASON : null, created_by_id: 'u1',
        },
      })
    }
  }
  const tenantOf = (coop: Coop, userId = 'manager-1'): Tenant => ({ userId, role: 'manager', htxCode: coop.code, htxProfileId: coop.id, userName: `Tên ${userId}` })
  const body = (over: Record<string, unknown> = {}) => ({ signal: 'ticket.void_rate' as const, ...WINDOW, assignee_ref: 'user:acc-1', due_date: dayOffset(3), ...over })
  const open = (t: Tenant, over: Record<string, unknown> = {}) => verify().execute(t, body(over) as never)

  const taskRows = (code: string) =>
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT id::text AS id, assignee_kind, assignee_ref, title_vi, note_vi, source_kind, source_id, data_status, needs_acceptance, status, proposal_id::text AS proposal_id
      FROM platform.staff_tasks WHERE htx_code = ${code}`
  const proposalRows = (code: string) =>
    prisma.$queryRaw<{ id: string; kind: string; origin: string; status: string; requested_by: string | null; payload: unknown; reason_vi: string }[]>`
      SELECT id::text AS id, kind, origin, status, requested_by, payload, reason_vi FROM platform.agent_proposals WHERE htx_code = ${code}`
  const eventsOf = (rowId: string) =>
    prisma.$queryRaw<{ op: string; actor: string; old_data: unknown; new_data: unknown }[]>`SELECT op, actor, old_data, new_data FROM audit.events WHERE row_id = ${rowId} ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    ;({ verifyTask: verify } = require('@/application/anomaly/verify-task-services'))
    const { PostgresVerifyTaskRepository } = require('@/infrastructure/db/anomaly/PostgresVerifyTaskRepository')
    actions = new PostgresVerifyTaskRepository()
  })
  beforeEach(() => {
    mockMembers.mockReset()
    const people = [{ kind: 'user', ref: 'user:acc-1', name: 'Kế toán Hoa', role: 'accountant' }, { kind: 'user', ref: 'user:off-1', name: 'Cán bộ Minh', role: 'officer' }]
    mockMembers.mockImplementation(async (_htx: string, roles: string[]) => people.filter((p) => roles.includes(p.role)))
  })
  afterAll(async () => {
    const like = `AV%${CODE_SUFFIX}`
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code LIKE ${like}`
    await prisma.$disconnect()
  })

  it('20 tickets with voids give one executed user-origin proposal and one task for the chosen accountant, with the fixed title', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const t = tenantOf(c)
    const answer = await open(t)

    expect(answer).toMatchObject({ created: true, hypothesisId: HYPOTHESIS_ID, proposal: { status: 'executed' }, task: { status: 'open' } })
    const proposals = await proposalRows(c.code)
    expect(proposals).toHaveLength(1)
    expect(proposals[0]).toMatchObject({ kind: 'staff.task.verify', origin: 'user', status: 'executed', requested_by: 'manager-1' })
    const rows = await taskRows(c.code)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      assignee_kind: 'user', assignee_ref: 'acc-1', source_kind: 'anomaly.verify', source_id: HYPOTHESIS_ID, data_status: 'real', needs_acceptance: false, status: 'open',
      title_vi: 'Đối chiếu 2 phiếu hủy với sổ cân tay và xác nhận thao tác người cân (20/11/2026 - 26/11/2026)', proposal_id: proposals[0].id,
    })
    expect(rows[0].note_vi).toBe('Đã đối chiếu các phiếu hủy trong kỳ với sổ cân tay và ghi lại kết quả xác nhận thao tác người cân.')
    expect(answer.task?.id).toBe(rows[0].id)
    expect(mockMembers).toHaveBeenCalledWith(c.code, ['accountant'])
  })

  it('with both signals run, no row, event or proposal holds a void reason or a master name', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    // Five finished out-of-band batches in the window: the minimum sample of the second signal, each carrying a master's name.
    for (let i = 0; i < 5; i++) {
      await prisma.processingBatch.create({
        data: { htx_profile_id: c.id, batch_code: `AV-B-${run}-${c.code}-${i}`, processed_on: new Date('2026-11-22T00:00:00Z'), status: 'FINISHED', out_of_band: true, master_name: PRIVATE_MASTER, created_by_id: 'u1' },
      })
    }
    const voidAnswer = await open(tenantOf(c))
    const bandAnswer = await open(tenantOf(c), { signal: 'batch.out_of_band_rate', assignee_ref: 'user:off-1' })
    expect(voidAnswer.created).toBe(true)
    expect(bandAnswer.created).toBe(true)
    const proposals = await proposalRows(c.code)
    const tasks = await taskRows(c.code)
    expect(tasks.map((t) => t.source_id).sort()).toEqual([`batch.out_of_band_rate:${WINDOW.from}..${WINDOW.to}`, HYPOTHESIS_ID])
    const events = (await Promise.all([...proposals.map((p) => p.id), ...tasks.map((r) => r.id as string)].map(eventsOf))).flat()
    expect(events.length).toBeGreaterThan(0)
    const everything = JSON.stringify({ proposals, tasks, events })
    expect(everything).not.toContain(PRIVATE_REASON)
    expect(everything).not.toContain(PRIVATE_MASTER)
  })

  it('an overdue proposed row does not block the hypothesis: a new request expires it and makes the task', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    // A proposal left behind between create and decide (a crash): proposed, and past its expiry.
    await prisma.$executeRaw`
      INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, origin, requested_by, dedupe_key, expires_at, subject_ids, correlation_id, created_at)
      VALUES (${c.code}, 'assistant', 'staff.task.verify', '{}'::jsonb, 'x', '{"rows":[],"sha256":"x"}'::jsonb, 'low', 'user', 'manager-1',
              ${`staff.task.verify:${JSON.stringify([HYPOTHESIS_ID])}`}, now() - interval '2 hours', ARRAY[${HYPOTHESIS_ID}]::text[], gen_random_uuid(), now() - interval '3 hours')`
    expect(await actions.find(c.code, HYPOTHESIS_ID)).toMatchObject({ proposalStatus: 'proposed', task: null })
    const answer = await open(tenantOf(c))
    expect(answer).toMatchObject({ created: true, task: { status: 'open' } })
    expect(await taskRows(c.code)).toHaveLength(1)
    expect((await proposalRows(c.code)).map((p) => p.status).sort()).toEqual(['executed', 'expired'])
  })

  it('19 tickets create nothing: no proposal, no task', async () => {
    const c = await newCoop()
    await tickets(c, 17, 2)
    await expect(open(tenantOf(c))).rejects.toMatchObject({ code: 'ANOMALY_THIN_EVIDENCE' })
    expect(await proposalRows(c.code)).toEqual([])
    expect(await taskRows(c.code)).toEqual([])
  })

  it('a window with 20 tickets and no void has nothing to verify and creates nothing', async () => {
    const c = await newCoop()
    await tickets(c, 20, 0)
    await expect(open(tenantOf(c))).rejects.toMatchObject({ code: 'ANOMALY_THIN_EVIDENCE' })
    expect(await taskRows(c.code)).toEqual([])
  })

  it('a person who does not hold the owner role gets no task and no proposal', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    await expect(open(tenantOf(c), { assignee_ref: 'user:someone-else' })).rejects.toMatchObject({ code: 'ANOMALY_ASSIGNEE_ROLE' })
    expect(await proposalRows(c.code)).toEqual([])
    expect(await taskRows(c.code)).toEqual([])
  })

  it('a repeat answers the existing task and writes nothing', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const first = await open(tenantOf(c))
    const again = await open(tenantOf(c))
    expect(again.created).toBe(false)
    expect(again.task?.id).toBe(first.task?.id)
    expect(await taskRows(c.code)).toHaveLength(1)
    expect(await proposalRows(c.code)).toHaveLength(1)
  })

  it('a repeat by another manager of the same cooperative answers the same task too', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const first = await open(tenantOf(c))
    const other = await open(tenantOf(c, 'manager-2'))
    expect(other.created).toBe(false)
    expect(other.task?.id).toBe(first.task?.id)
    expect(await taskRows(c.code)).toHaveLength(1)
  })

  it('two requests at the same moment give one task, and both answers name it', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const answers = await Promise.all([open(tenantOf(c)), open(tenantOf(c))])
    expect(answers[0].task?.id).toBe(answers[1].task?.id)
    expect(answers.filter((a) => a.created)).toHaveLength(1)
    expect(await taskRows(c.code)).toHaveLength(1)
    expect((await proposalRows(c.code)).filter((p) => ['proposed', 'approved'].includes(p.status))).toEqual([])
  })

  it('five requests at the same moment still give one task', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => open(tenantOf(c))))
    expect(new Set(answers.map((a) => a.task?.id)).size).toBe(1)
    expect(await taskRows(c.code)).toHaveLength(1)
  })

  it('after the task is finished no second task is opened for the same hypothesis (as with a converted note); another window is a new hypothesis', async () => {
    const c = await newCoop()
    await tickets(c, 18, 2)
    const first = await open(tenantOf(c))
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', done_at = now(), closed_reason = 'done' WHERE id = ${first.task?.id}::uuid AND htx_code = ${c.code}`
    const again = await open(tenantOf(c))
    expect(again).toMatchObject({ created: false, task: { id: first.task?.id, status: 'done' } })
    expect(await taskRows(c.code)).toHaveLength(1)
    // The window 2026-11-13..2026-11-19 is another hypothesis: its own rule decides (here: no ticket, so thin evidence).
    await expect(open(tenantOf(c), { from: '2026-11-13', to: '2026-11-19' })).rejects.toMatchObject({ code: 'ANOMALY_THIN_EVIDENCE' })
  })

  it('cooperative B cannot see or reuse the action of A, and the same window in B is independent', async () => {
    const a = await newCoop()
    const b = await newCoop()
    await tickets(a, 18, 2)
    await tickets(b, 25, 5)
    const first = await open(tenantOf(a))
    expect(await actions.find(b.code, HYPOTHESIS_ID)).toBeNull()
    expect((await actions.find(a.code, HYPOTHESIS_ID))?.task?.id).toBe(first.task?.id)

    const second = await open(tenantOf(b))
    expect(second.created).toBe(true)
    expect(second.task?.id).not.toBe(first.task?.id)
    expect(await taskRows(a.code)).toHaveLength(1)
    expect(await taskRows(b.code)).toHaveLength(1)
    // B's task counts B's five voided tickets; A's counts A's two.
    expect((await taskRows(b.code))[0].title_vi).toContain('Đối chiếu 5 phiếu hủy')
    expect((await taskRows(a.code))[0].title_vi).toContain('Đối chiếu 2 phiếu hủy')
  })

  it('find reads the latest proposal when no task exists, and nothing for a hypothesis nobody opened', async () => {
    const c = await newCoop()
    expect(await actions.find(c.code, HYPOTHESIS_ID)).toBeNull()
    await tickets(c, 18, 2)
    await open(tenantOf(c))
    expect(await actions.find(c.code, 'batch.out_of_band_rate:2026-11-20..2026-11-26')).toBeNull()
    expect(await actions.find(c.code, HYPOTHESIS_ID)).toMatchObject({ proposalStatus: 'executed', task: { status: 'open', assigneeName: 'Kế toán Hoa' } })
  })
})

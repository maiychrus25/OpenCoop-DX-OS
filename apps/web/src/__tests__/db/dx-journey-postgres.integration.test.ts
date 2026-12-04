/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when DX_JOURNEY_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   DX_JOURNEY_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/dx-journey-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own new cooperative. Published HPDI-Mini snapshots cannot be
// deleted, so those rows (and their cooperatives) stay; the journey, task and plan rows are removed at the end.

export {}

const url = process.env.DX_JOURNEY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('DX_JOURNEY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('DX Journey on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let errors: typeof import('@/domain/errors')
  let store: import('@/infrastructure/db/dx-journey/PostgresDxJourneyStore').PostgresDxJourneyStore
  let service: import('@/application/dx-journey/DxJourneyService').DxJourneyService
  type Viewer = import('@/application/dx-journey/DxJourneyService').JourneyViewer

  const run = String(Date.now()).slice(-6)
  let counter = 0
  const GOAL = 'journal_on_time_rate'
  const MEMBERS = ['user:u1', 'user:u2']

  const newCoop = async (): Promise<Viewer> => {
    const htxCode = `DJ${String(counter++).padStart(2, '0')}${run}`
    const profile = await prisma.htxProfile.create({ data: { name: 'HTX journey', address: 'x', crop_types: [], htx_code: htxCode } })
    return { htxCode, htxProfileId: profile.id, userId: 'u1' }
  }
  const publishSnapshot = async (v: Viewer) => {
    const { PrismaHpdiMiniAssessmentRepository } = require('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository')
    const repo = new PrismaHpdiMiniAssessmentRepository()
    const { id, rowVersion } = await repo.startCollecting(v.htxProfileId, 'u1')
    await repo.publish(v.htxProfileId, id, rowVersion, {
      pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, answers: { P: 20, D: 10, I: 10 }, inputHash: 'a'.repeat(64),
      dataStatus: 'real', assessedAt: new Date(), publishedBy: 'u1',
    })
  }
  const currentSeason = () => {
    const { seasonOfDay } = require('@/domain/agent/strategy')
    const { vnDayOf } = require('@/domain/shared/local-day')
    return seasonOfDay(vnDayOf(new Date())) as string
  }
  const adoptPlan = (htx: string, season = currentSeason()) =>
    prisma.$executeRaw`
      INSERT INTO platform.strategy_plans (htx_code, season, goals, priorities, initiatives, status, adopted_by, adopted_at)
      VALUES (${htx}, ${season}, ${JSON.stringify([{ key: GOAL, label_vi: 'Nhật ký đúng hạn' }])}::jsonb, '[]'::jsonb, '[]'::jsonb, 'adopted', 'u1', now())`
  const newTask = async (htx: string, goalKey: string | null = GOAL) =>
    (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.staff_tasks (htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, proposal_id, goal_key)
        VALUES (${htx}, 'Chốt sổ nhật ký', '2026-12-31', 'user', 'u1', 'An', 'manual', gen_random_uuid(), ${goalKey})
        RETURNING id::text AS id`
    )[0].id
  const finishTask = (id: string, reason = 'done') =>
    prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', closed_reason = ${reason}, done_at = now() WHERE id = ${id}::uuid`

  const pain = (over: Record<string, unknown> = {}) => ({
    stage: 'pain' as const, painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày chốt kỳ', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
    baselineValue: 12, dataStatus: 'real' as const, stopCriteriaVi: 'Dừng nếu không giảm', sponsorUserId: 'u2', ...over,
  })
  const review = (over: Record<string, unknown> = {}) => ({ stage: 'review' as const, afterValue: 8, dataStatus: 'real' as const, decision: 'hold' as const, decisionNoteVi: 'Giữ nguyên', ...over })
  // Prisma puts the SQLSTATE and the constraint name in the error text.
  const rejectsWith = (p: Promise<unknown>, constraint: string) => expect(p).rejects.toThrow(new RegExp(`23514[\\s\\S]*${constraint}`))
  const code = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? 'ERR')
  // Prisma sends strings as text and numbers as float8/int8: a placeholder needs the column's type or Postgres fails with 42804 before any CHECK runs.
  const CAST: Record<string, string> = { next_action_task_id: '::uuid', metric_window_days: '::int', baseline_value: '::numeric', after_value: '::numeric' }
  const rawInsert = (htx: string, cols: Record<string, string | number | null>, stage: string, status = 'real') =>
    prisma.$executeRawUnsafe(
      `INSERT INTO platform.dx_journey_records (htx_code, cycle_no, seq, stage, recorded_by, data_status, ${Object.keys(cols).join(', ')})
       VALUES ($1, 1, ${1 + Math.floor(Math.random() * 1e6)}, $2, 'u1', $3, ${Object.keys(cols).map((k, i) => `$${i + 4}${CAST[k] ?? ''}`).join(', ')})`,
      htx, stage, status, ...Object.values(cols)
    )
  const auditOf = (id: string) =>
    prisma.$queryRaw<{ op: string; old_data: unknown; new_data: unknown }[]>`
      SELECT op, old_data, new_data FROM audit.events WHERE table_name = 'dx_journey_records' AND row_id = ${id} ORDER BY id`

  const buildService = () => {
    const { DxJourneyService, MissingJourneyEvidenceSource } = require('@/application/dx-journey/DxJourneyService')
    const { PostgresJourneyReaders } = require('@/infrastructure/db/dx-journey/PostgresDxJourneyStore')
    const { PrismaHpdiMiniAssessmentRepository } = require('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository')
    return new DxJourneyService({
      store, readers: new PostgresJourneyReaders(), snapshots: new PrismaHpdiMiniAssessmentRepository(),
      directory: { usersStrictWithRoles: async () => MEMBERS.map((ref) => ({ ref })) },
      evidence: new MissingJourneyEvidenceSource(),
    })
  }

  beforeAll(() => {
    const widened = new URL(url!)
    widened.searchParams.set('connection_limit', '8')
    process.env.DATABASE_URL = widened.toString()
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    errors = require('@/domain/errors')
    const { PostgresDxJourneyStore } = require('@/infrastructure/db/dx-journey/PostgresDxJourneyStore')
    store = new PostgresDxJourneyStore()
    service = buildService()
  })

  afterAll(async () => {
    // The table refuses DELETE; the test's own rows go with the trigger off for this transaction only.
    await prisma.$transaction([
      prisma.$executeRawUnsafe('ALTER TABLE platform.dx_journey_records DISABLE TRIGGER dx_journey_records_append_only'),
      prisma.$executeRaw`DELETE FROM platform.dx_journey_records WHERE htx_code LIKE ${'DJ%' + run}`,
      prisma.$executeRawUnsafe('ALTER TABLE platform.dx_journey_records ENABLE TRIGGER dx_journey_records_append_only'),
    ])
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code LIKE ${'DJ%' + run}`
    await prisma.$executeRaw`DELETE FROM platform.strategy_plans WHERE htx_code LIKE ${'DJ%' + run}`
    await prisma.$executeRaw`DELETE FROM platform.user_quick_notes WHERE htx_code LIKE ${'DJ%' + run}`
    await prisma.$disconnect()
  })

  it('walks the whole journey for a cooperative with zero apps and installs nothing', async () => {
    const v = await newCoop()
    await publishSnapshot(v)
    await adoptPlan(v.htxCode)
    const task = await newTask(v.htxCode)
    const apps = () => prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.app_enablements WHERE htx_code = ${v.htxCode}`
    expect((await apps())[0].n).toBe(0)

    expect(await service.record(v, { stage: 'assessment' })).toMatchObject({ cycleNo: 1, seq: 1, miniVersion: 'hpdi-mini@1.0.0', formulaVersion: 'hpdi-formula@1.0.0', dataStatus: 'real' })
    await service.record(v, pain({ baselineValue: null, dataStatus: 'insufficient_evidence' }))
    await service.record(v, { stage: 'quick_win', ownerUserId: 'u1', backupUserId: 'u2', goalKey: GOAL, nextActionTaskId: task })
    expect(await code(service.record(v, review()))).toBe('NEXT_ACTION_NOT_DONE')
    await finishTask(task)
    expect(await code(service.record(v, review({ decision: 'integrate' })))).toBe('GROWTH_GATE_CLOSED')
    await service.record(v, review({ afterValue: null, dataStatus: 'insufficient_evidence', decision: 'stop' }))

    const o = await service.overview(v)
    expect(o).toMatchObject({ cycleNo: 1, stage: 'review', reviewDue: false })
    expect(o.records.map((r) => r.stage)).toEqual(['assessment', 'pain', 'quick_win', 'review'])
    expect(o.records[1]).toMatchObject({ baselineValue: null, dataStatus: 'insufficient_evidence' })
    // After the review a new cycle starts with a fresh assessment and the old cycle stays.
    expect(await service.record(v, { stage: 'assessment' })).toMatchObject({ cycleNo: 2, seq: 1 })
    expect((await service.overview(v)).earlier.records).toHaveLength(4)
    expect((await apps())[0].n).toBe(0)
  })

  it('refuses UPDATE and DELETE of a record', async () => {
    const v = await newCoop()
    await publishSnapshot(v)
    const { id } = await service.record(v, { stage: 'assessment' })
    await expect(prisma.$executeRaw`UPDATE platform.dx_journey_records SET recorded_by = 'x' WHERE id = ${id}::uuid`).rejects.toThrow(/append-only/)
    await expect(prisma.$executeRaw`DELETE FROM platform.dx_journey_records WHERE id = ${id}::uuid`).rejects.toThrow(/append-only/)
    expect((await service.overview(v)).records).toHaveLength(1)
  })

  it('keeps cooperatives apart: no reading of the other records, and no use of its snapshot, goal or task', async () => {
    const [a, b] = [await newCoop(), await newCoop()]
    await publishSnapshot(a)
    await adoptPlan(a.htxCode)
    const taskOfA = await newTask(a.htxCode)
    await service.record(a, { stage: 'assessment' })
    expect(await service.overview(b)).toMatchObject({ cycleNo: null, records: [], blockers: ['ASSESSMENT_REQUIRED'] })
    // B has no snapshot of its own: the one of A does not count.
    expect(await code(service.record(b, { stage: 'assessment' }))).toBe('ASSESSMENT_REQUIRED')
    await publishSnapshot(b)
    await service.record(b, { stage: 'assessment' })
    await service.record(b, pain())
    // B has no adopted plan: the goal of A does not count; with a plan of its own, the task of A still does not.
    expect(await code(service.record(b, { stage: 'quick_win', ownerUserId: 'u1', backupUserId: null, goalKey: GOAL, nextActionTaskId: taskOfA }))).toBe('GOAL_NOT_ADOPTED')
    await adoptPlan(b.htxCode)
    expect(await code(service.record(b, { stage: 'quick_win', ownerUserId: 'u1', backupUserId: null, goalKey: GOAL, nextActionTaskId: taskOfA }))).toBe('NEXT_ACTION_INVALID')
    expect(await store.currentCycle(b.htxCode)).toHaveLength(2)
    expect((await store.currentCycle(a.htxCode)).every((r) => r.htxCode === a.htxCode)).toBe(true)
  })

  it('uses the adopted plan of the current season only, not one of an older season', async () => {
    const v = await newCoop()
    await publishSnapshot(v)
    await adoptPlan(v.htxCode, '2020-Q1')
    const task = await newTask(v.htxCode)
    await service.record(v, { stage: 'assessment' })
    await service.record(v, pain())
    const body = { stage: 'quick_win' as const, ownerUserId: 'u1', backupUserId: null, goalKey: GOAL, nextActionTaskId: task }
    expect(await code(service.record(v, body))).toBe('GOAL_NOT_ADOPTED')
    await adoptPlan(v.htxCode)
    expect((await service.record(v, body)).stage).toBe('quick_win')
  })

  describe('the CHECKs refuse what the API would never send', () => {
    it('a pain row that carries a decision', async () => {
      const v = await newCoop()
      await rejectsWith(
        rawInsert(v.htxCode, { pain_vi: 'x', metric_name_vi: 'x', metric_unit: 'x', metric_window_days: 30, metric_source_vi: 'x', baseline_value: 1, stop_criteria_vi: 'x', sponsor_user_id: 'u2', decision: 'hold' }, 'pain'),
        'dx_journey_records_review_cols'
      )
    })
    it('a null baseline marked real, and a value marked insufficient', async () => {
      const v = await newCoop()
      const full = { pain_vi: 'x', metric_name_vi: 'x', metric_unit: 'x', metric_window_days: 30, metric_source_vi: 'x', stop_criteria_vi: 'x', sponsor_user_id: 'u2' }
      await rejectsWith(rawInsert(v.htxCode, { ...full, baseline_value: null }, 'pain', 'real'), 'dx_journey_records_baseline')
      await rejectsWith(rawInsert(v.htxCode, { ...full, baseline_value: 3 }, 'pain', 'insufficient_evidence'), 'dx_journey_records_baseline')
      await rawInsert(v.htxCode, { ...full, baseline_value: null }, 'pain', 'insufficient_evidence')
    })
    it('a pain row missing a required text, over-long texts and a window of 367 days', async () => {
      const v = await newCoop()
      const full = { pain_vi: 'x', metric_name_vi: 'x', metric_unit: 'x', metric_window_days: 30, metric_source_vi: 'x', baseline_value: 1, stop_criteria_vi: 'x', sponsor_user_id: 'u2' }
      await rejectsWith(rawInsert(v.htxCode, { ...full, pain_vi: null }, 'pain'), 'dx_journey_records_pain_cols')
      await rejectsWith(rawInsert(v.htxCode, { ...full, pain_vi: 'a'.repeat(301) }, 'pain'), 'dx_journey_records_pain_cols')
      await rejectsWith(rawInsert(v.htxCode, { ...full, metric_unit: 'a'.repeat(21) }, 'pain'), 'dx_journey_records_pain_cols')
      await rejectsWith(rawInsert(v.htxCode, { ...full, metric_window_days: 367 }, 'pain'), 'dx_journey_records_pain_cols')
      await rawInsert(v.htxCode, { ...full, pain_vi: 'a'.repeat(300), metric_unit: 'a'.repeat(20), metric_window_days: 366 }, 'pain')
    })
    it('a quick win with the owner as backup, and an assessment carrying an owner', async () => {
      const v = await newCoop()
      const task = await newTask(v.htxCode)
      await rejectsWith(rawInsert(v.htxCode, { owner_user_id: 'u1', backup_user_id: 'u1', goal_key: GOAL, next_action_task_id: task }, 'quick_win'), 'dx_journey_records_quick_win_cols')
      await rejectsWith(rawInsert(v.htxCode, { assessment_snapshot_id: 's', formula_version: 'f', mini_version: 'm', owner_user_id: 'u1' }, 'assessment'), 'dx_journey_records_quick_win_cols')
    })
    it('a review without a decision note, and an unknown decision or data status', async () => {
      const v = await newCoop()
      await rejectsWith(rawInsert(v.htxCode, { after_value: 1, decision: 'hold', decided_by: 'u1' }, 'review'), 'dx_journey_records_review_cols')
      await rejectsWith(rawInsert(v.htxCode, { after_value: 1, decision: 'expand', decision_note_vi: 'x', decided_by: 'u1' }, 'review'), 'dx_journey_records_decision_check')
      await rejectsWith(rawInsert(v.htxCode, { assessment_snapshot_id: 's', formula_version: 'f', mini_version: 'm' }, 'assessment', 'guess'), 'dx_journey_records_data_status_check')
    })
    it('a second record at the same position', async () => {
      const v = await newCoop()
      const cols = { assessment_snapshot_id: 's', formula_version: 'f', mini_version: 'm' }
      const insert = () => prisma.$executeRawUnsafe(`INSERT INTO platform.dx_journey_records (htx_code, cycle_no, seq, stage, recorded_by, data_status, assessment_snapshot_id, formula_version, mini_version) VALUES ($1, 1, 1, 'assessment', 'u1', 'real', $2, $3, $4)`, v.htxCode, cols.assessment_snapshot_id, cols.formula_version, cols.mini_version)
      await insert()
      // A unique violation carries the SQLSTATE and the key columns, not the constraint name (a CHECK violation does name it).
      await expect(insert()).rejects.toThrow(/23505[\s\S]*\(htx_code, cycle_no, seq\)=/)
      const unique = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = t.relnamespace
        WHERE c.conname = 'dx_journey_records_position' AND c.contype = 'u' AND ns.nspname = 'platform' AND t.relname = 'dx_journey_records'`
      expect(unique[0].n).toBe(1)
    })
  })

  it('masks the five _vi texts in the audit event while the row keeps them, and quick notes and task outcomes stay masked', async () => {
    const v = await newCoop()
    await publishSnapshot(v)
    await service.record(v, { stage: 'assessment' })
    const p = await service.record(v, pain({ painVi: 'nỗi đau riêng tư 0987654321', metricNameVi: 'chỉ số riêng', metricSourceVi: 'nguồn riêng', stopCriteriaVi: 'điều kiện dừng riêng' }))
    await adoptPlan(v.htxCode)
    const task = await newTask(v.htxCode)
    await service.record(v, { stage: 'quick_win', ownerUserId: 'u1', backupUserId: null, goalKey: GOAL, nextActionTaskId: task })
    await finishTask(task)
    const r = await service.record(v, review({ decisionNoteVi: 'ghi chú quyết định riêng' }))

    const [insert] = await auditOf(p.id)
    expect(insert.op).toBe('INSERT')
    const actor = await prisma.$queryRaw<{ actor: string }[]>`SELECT actor FROM audit.events WHERE table_name = 'dx_journey_records' AND row_id = ${p.id}`
    expect(actor[0].actor).toBe('user:u1')
    expect(insert.new_data).toMatchObject({ pain_vi: '<redacted>', metric_name_vi: '<redacted>', metric_source_vi: '<redacted>', stop_criteria_vi: '<redacted>', metric_unit: 'ngày', stage: 'pain' })
    expect(JSON.stringify(await auditOf(p.id))).not.toMatch(/nỗi đau riêng|chỉ số riêng|nguồn riêng|điều kiện dừng riêng|0987654321/)
    expect((await auditOf(r.id))[0].new_data).toMatchObject({ decision_note_vi: '<redacted>', decision: 'hold' })
    // The row itself keeps the typed text.
    const stored = (await store.currentCycle(v.htxCode)).find((x) => x.id === p.id)
    expect(stored).toMatchObject({ painVi: 'nỗi đau riêng tư 0987654321', metricNameVi: 'chỉ số riêng' })

    // The earlier masks survive the replaced audit functions.
    const note = (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.user_quick_notes (htx_code, owner_user_id, owner_role, content, tags, data_status)
        VALUES (${v.htxCode}, 'u1', 'manager', 'ghi chú cá nhân bí mật', ARRAY['nhãn bí mật']::text[], 'real') RETURNING id::text AS id`
    )[0].id
    const noteEvents = await prisma.$queryRaw<{ new_data: unknown }[]>`SELECT new_data FROM audit.events WHERE table_name = 'user_quick_notes' AND row_id = ${note}`
    expect(noteEvents[0].new_data).toMatchObject({ content: '<redacted>', tags: '<redacted>' })
    const task2 = await newTask(v.htxCode)
    await prisma.$executeRaw`UPDATE platform.staff_tasks SET status = 'done', closed_reason = 'done', done_at = now(), outcome_vi = 'kết quả việc bí mật' WHERE id = ${task2}::uuid`
    const taskEvents = await prisma.$queryRaw<{ new_data: unknown }[]>`SELECT new_data FROM audit.events WHERE table_name = 'staff_tasks' AND row_id = ${task2} AND op = 'UPDATE'`
    expect(taskEvents[0].new_data).toMatchObject({ outcome_vi: '<redacted>' })
    expect(JSON.stringify([noteEvents, taskEvents])).not.toMatch(/bí mật/)
  })

  it('offers a manager only the people, goal and open tasks of the own cooperative, and writes nothing', async () => {
    const [a, b] = [await newCoop(), await newCoop()]
    await adoptPlan(a.htxCode)
    await adoptPlan(b.htxCode)
    const [openA, doneA, otherGoalA, openB] = [await newTask(a.htxCode), await newTask(a.htxCode), await newTask(a.htxCode, 'goal_none'), await newTask(b.htxCode)]
    await finishTask(doneA)
    const { DxJourneyService, MissingJourneyEvidenceSource } = require('@/application/dx-journey/DxJourneyService')
    const { PostgresJourneyReaders } = require('@/infrastructure/db/dx-journey/PostgresDxJourneyStore')
    const { PrismaHpdiMiniAssessmentRepository } = require('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository')
    // The directory is Keycloak in production; here each cooperative has its own person.
    const directory = { usersStrictWithRoles: async (htx: string) => [{ ref: htx === a.htxCode ? 'user:ua' : 'user:ub', name: htx === a.htxCode ? 'An' : 'Bình', role: 'manager' }] }
    const svc = new DxJourneyService({ store, readers: new PostgresJourneyReaders(), snapshots: new PrismaHpdiMiniAssessmentRepository(), directory, evidence: new MissingJourneyEvidenceSource() })
    // A cooperative with no plan this season: goals null and no task.
    const c = await newCoop()
    await newTask(c.htxCode)
    const mine = [a.htxCode, b.htxCode, c.htxCode]
    // Only this test's cooperatives; the audit rows of their tasks and plans count too (the audit trigger writes them on any insert).
    const counts = async () =>
      (await prisma.$queryRaw<{ journey: number; audit: number }[]>`
        SELECT (SELECT count(*) FROM platform.dx_journey_records WHERE htx_code = ANY(${mine}::text[]))::int AS journey,
               (SELECT count(*) FROM audit.events WHERE table_name IN ('dx_journey_records', 'staff_tasks', 'strategy_plans')
                  AND COALESCE(new_data->>'htx_code', old_data->>'htx_code') = ANY(${mine}::text[]))::int AS audit`)[0]

    // Nothing but the three reads sits between the two counts.
    const before = await counts()
    const answerA = await svc.choices(a)
    const answerB = await svc.choices(b)
    const answerC = await svc.choices(c)
    const after = await counts()
    expect(after).toEqual(before)
    expect(before.audit).toBeGreaterThan(0)

    expect(answerA.people).toEqual([{ userId: 'ua', name: 'An', role: 'manager' }])
    expect(answerA.goals).toEqual([{ key: GOAL, labelVi: 'Nhật ký đúng hạn' }])
    // The finished task and the task of a goal outside the plan are not offered; the task of B never is.
    expect(answerA.tasks.map((t: { id: string }) => t.id)).toEqual([openA])
    expect(answerA.tasks[0]).toMatchObject({ titleVi: 'Chốt sổ nhật ký', assigneeName: 'An', status: 'open', goalKey: GOAL })
    expect(answerA.tasksPartial).toBe(false)
    expect(JSON.stringify(answerA)).not.toContain(openB)
    expect(JSON.stringify(answerA)).not.toContain(otherGoalA)
    expect(answerB.people).toEqual([{ userId: 'ub', name: 'Bình', role: 'manager' }])
    expect(answerB.tasks.map((t: { id: string }) => t.id)).toEqual([openB])
    expect(answerC).toMatchObject({ goals: null, tasks: [], tasksPartial: false })
  })

  it('two simultaneous appends at one position give one row and one conflict', async () => {
    const v = await newCoop()
    const row = { htxCode: v.htxCode, cycleNo: 1, seq: 1, stage: 'assessment' as const, recordedBy: 'u1', dataStatus: 'real' as const, assessmentSnapshotId: 's', formulaVersion: 'f', miniVersion: 'm' }
    const results = await Promise.allSettled([store.append(row), store.append({ ...row, recordedBy: 'u2' })])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toBeInstanceOf(errors.ConflictError)
    expect(await store.currentCycle(v.htxCode)).toHaveLength(1)
  })
})

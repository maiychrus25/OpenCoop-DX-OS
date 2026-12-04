/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when HPDI_ASSESSMENT_TEST_DATABASE_URL is set:
//   HPDI_ASSESSMENT_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/hpdi-mini-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Published rows and snapshots cannot be deleted, so each test works
// in its own new cooperative and the rows stay. Refusals are tried inside a transaction that always rolls back.

export {}

// Only the export route case below reads these: the session is replaced, the repository and the database are real.
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))

const url = process.env.HPDI_ASSESSMENT_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('HPDI_ASSESSMENT_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('HPDI-Mini assessments on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let errors: typeof import('@/domain/errors')
  let repo: import('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository').PrismaHpdiMiniAssessmentRepository

  const run = String(Date.now())
  let counter = 0
  const newHtx = async () =>
    (await prisma.htxProfile.create({ data: { name: 'HTX hpdi', address: 'x', crop_types: [], htx_code: `HP${String(counter++).padStart(2, '0')}${run.slice(-6)}` } })).id

  const response = (userId: string, role: 'manager' | 'officer' | 'accountant' = 'manager') =>
    ({ userId, role, answers: { P: 20, D: 10, I: 10 } as const, answeredAt: '2026-12-04T00:00:00.000Z' })
  const snapshot = (overrides: Record<string, unknown> = {}) => ({
    pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2 as const,
    answers: { P: 20 as const, D: 10 as const, I: 10 as const },
    inputHash: 'a'.repeat(64), dataStatus: 'synthetic' as const,
    assessedAt: new Date('2026-12-04T00:00:00Z'), publishedBy: 'u1', ...overrides,
  })

  class Rollback extends Error {}
  // Runs one statement inside a transaction that always rolls back; returns the database's message, or null when it ran.
  async function attempt(sql: string, ...params: unknown[]): Promise<string | null> {
    let outcome: string | null = null
    try {
      await prisma.$transaction(async (tx) => {
        try {
          await tx.$executeRawUnsafe(sql, ...params)
        } catch (error) {
          outcome = String(error)
        }
        throw new Rollback('always roll back')
      })
    } catch (error) {
      if (!(error instanceof Rollback)) outcome = outcome ?? String(error)
    }
    return outcome
  }

  beforeAll(async () => {
    const widened = new URL(url!)
    widened.searchParams.set('connection_limit', '8') // the overlap case holds one connection and polls on another
    process.env.DATABASE_URL = widened.toString()
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    errors = require('@/domain/errors')
    const { PrismaHpdiMiniAssessmentRepository } = require('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository')
    repo = new PrismaHpdiMiniAssessmentRepository()
  })

  afterAll(async () => { await prisma.$disconnect() })

  it('one collecting assessment per cooperative (second start is P2002)', async () => {
    const htx = await newHtx()
    await repo.startCollecting(htx, 'u1')
    await expect(repo.startCollecting(htx, 'u2')).rejects.toBeInstanceOf(errors.ConflictError)
    expect((await repo.findCollecting(htx))?.createdBy).toBe('u1')
    await expect(repo.findCollecting(await newHtx())).resolves.toBeNull()
  })

  it('putResponse merges per user and bumps row_version; foreign htx gets not_found', async () => {
    const [htx, other] = [await newHtx(), await newHtx()]
    const { id, rowVersion } = await repo.startCollecting(htx, 'u1')
    expect(rowVersion).toBe(1)
    await expect(repo.putResponse(htx, id, response('u1'))).resolves.toEqual({ rowVersion: 2 })
    await expect(repo.putResponse(htx, id, response('u2', 'officer'))).resolves.toEqual({ rowVersion: 3 })
    await expect(repo.putResponse(htx, id, { ...response('u1'), answers: { P: 30, D: 30, I: 0 } })).resolves.toEqual({ rowVersion: 4 })
    const row = await repo.findCollecting(htx)
    expect(Object.keys(row!.responses).sort()).toEqual(['u1', 'u2'])
    expect(row!.responses.u1.answers).toEqual({ P: 30, D: 30, I: 0 })
    await expect(repo.putResponse(other, id, response('u3'))).resolves.toBe('not_found')
    expect((await repo.findCollecting(htx))!.rowVersion).toBe(4)
  })

  it('publish freezes the assessment: a later putResponse is closed and a raw UPDATE raises restrict_violation', async () => {
    const htx = await newHtx()
    const { id, rowVersion } = await repo.startCollecting(htx, 'u1')
    await expect(repo.publish(htx, id, rowVersion + 5, snapshot())).resolves.toBe('stale_row_version')
    const published = await repo.publish(htx, id, rowVersion, snapshot())
    expect(published).toMatchObject({ assessmentId: id, supersedesId: null, isOfficial: false, miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0' })
    await expect(repo.putResponse(htx, id, response('u9'))).resolves.toBe('closed')
    await expect(repo.publish(htx, id, rowVersion + 1, snapshot())).resolves.toBe('closed')
    await expect(repo.publish(await newHtx(), id, rowVersion, snapshot())).resolves.toBe('not_found')
    expect(await attempt('UPDATE core.assessments SET created_by = $1 WHERE id = $2', 'x', id)).toMatch(/a published assessment never changes/)
    expect(await attempt('DELETE FROM core.assessments WHERE id = $1', id)).toMatch(/append-only/)
    expect(await attempt('TRUNCATE core.assessments CASCADE')).toMatch(/append-only/)
  })

  it('snapshot UPDATE/DELETE/TRUNCATE raise restrict_violation (inside a rolled-back transaction)', async () => {
    const htx = await newHtx()
    const { id, rowVersion } = await repo.startCollecting(htx, 'u1')
    const s = (await repo.publish(htx, id, rowVersion, snapshot())) as { id: string }
    expect(await attempt('UPDATE core.assessment_snapshots SET level = 3 WHERE id = $1', s.id)).toMatch(/append-only/)
    expect(await attempt('DELETE FROM core.assessment_snapshots WHERE id = $1', s.id)).toMatch(/append-only/)
    expect(await attempt('TRUNCATE core.assessment_snapshots CASCADE')).toMatch(/append-only/)
  })

  it('CHECK refuses mode full, is_official true, p_tenths 150, h_tenths < 100', async () => {
    const htx = await newHtx()
    const { id } = await repo.startCollecting(htx, 'u1')
    expect(await attempt(`INSERT INTO core.assessments (htx_profile_id, mode, method_id, status, created_by, published_at) VALUES ($1, 'full', 'hpdi-mini@1.0.0', 'published', 'u', now())`, htx)).toMatch(/assessments_check/)
    const snap = (tenths: string, level: number, extraCol = '', extraVal = '') =>
      `INSERT INTO core.assessment_snapshots (htx_profile_id, assessment_id, mode, mini_method_id, formula_method_id, p_tenths, d_tenths, i_tenths, h_tenths, level, answers, responses, respondent_count, input_hash, data_status, assessed_at, published_by${extraCol})
       VALUES ($1, $2, 'mini', 'hpdi-mini@1.0.0', 'hpdi-formula@1.0.0', ${tenths}, ${level}, '{}', '{}', 0, '${'b'.repeat(64)}', 'synthetic', now(), 'u'${extraVal})`
    expect(await attempt(snap('200, 100, 100, 600', 2), htx, id)).toBeNull() // control: valid numbers pass every check and the keys
    expect(await attempt(snap('200, 100, 100, 600', 2, ', is_official', ', true'), htx, id)).toMatch(/assessment_snapshots_check/)
    expect(await attempt(snap('200, 100, 100, 600', 2, ', axis_method_id', ", 'dti-axis-agri@0.1.0'"), htx, id)).toMatch(/assessment_snapshots_check/)
    expect(await attempt(snap('150, 100, 100, 650', 2), htx, id)).toMatch(/assessment_snapshots_check/)
    expect(await attempt(snap('300, 300, 300, 100', 5), htx, id)).toBeNull() // h = 100 is the floor
    expect(await attempt(snap('300, 300, 300, 100', 4), htx, id)).toMatch(/assessment_snapshots_check/) // the level must match h
    expect(await attempt(snap('300, 300, 300, 0', 5), htx, id)).toMatch(/assessment_snapshots_check/)
  })

  it('the snapshot freezes the responses stored in the assessment, not a caller copy', async () => {
    const htx = await newHtx()
    const a = await repo.startCollecting(htx, 'u1')
    const put = await repo.putResponse(htx, a.id, response('u1')) as { rowVersion: number }
    const s = await repo.publish(htx, a.id, put.rowVersion, snapshot({ responses: { x: response('x') }, respondentCount: 9 }))
    expect(s).toMatchObject({ respondentCount: 1 })
    expect(Object.keys((s as { responses: object }).responses)).toEqual(['u1'])
  })

  it('HP08: S1 published, A2 published -> S2.supersedes_id = S1, S1 row byte-identical before and after, latestSnapshot = S2', async () => {
    const htx = await newHtx()
    const a1 = await repo.startCollecting(htx, 'u1')
    const s1 = (await repo.publish(htx, a1.id, a1.rowVersion, snapshot())) as { id: string }
    await expect(repo.latestSnapshot(htx)).resolves.toMatchObject({ id: s1.id })
    const before = JSON.stringify(await repo.snapshotById(htx, s1.id))
    const a2 = await repo.startCollecting(htx, 'u1')
    const s2 = await repo.publish(htx, a2.id, a2.rowVersion, snapshot({ pTenths: 300, dTenths: 0, iTenths: 0, hTenths: 700, level: 2 }))
    expect(s2).toMatchObject({ supersedesId: s1.id, pTenths: 300 })
    expect(JSON.stringify(await repo.snapshotById(htx, s1.id))).toBe(before)
    await expect(repo.latestSnapshot(htx)).resolves.toMatchObject({ id: (s2 as { id: string }).id })
    await expect(repo.snapshotById(await newHtx(), s1.id)).resolves.toBeNull()
  })

  it('the unique index refuses a second successor of the same snapshot', async () => {
    const htx = await newHtx()
    const a1 = await repo.startCollecting(htx, 'u1')
    const s1 = (await repo.publish(htx, a1.id, a1.rowVersion, snapshot())) as { id: string }
    const a2 = await repo.startCollecting(htx, 'u1')
    await repo.publish(htx, a2.id, a2.rowVersion, snapshot())
    // A third published assessment (raw insert: a second collecting one is refused) tries to supersede S1 again.
    const raw = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO core.assessments (htx_profile_id, mode, method_id, status, created_by, published_at) VALUES ($1, 'mini', 'hpdi-mini@1.0.0', 'published', 'u1', now()) RETURNING id`, htx)
    expect(await attempt(
      `INSERT INTO core.assessment_snapshots (htx_profile_id, assessment_id, mode, mini_method_id, formula_method_id, p_tenths, d_tenths, i_tenths, h_tenths, level, answers, responses, respondent_count, input_hash, data_status, assessed_at, published_by, supersedes_id)
       VALUES ($1, $2, 'mini', 'hpdi-mini@1.0.0', 'hpdi-formula@1.0.0', 200, 100, 100, 600, 2, '{}', '{}', 0, '${'c'.repeat(64)}', 'synthetic', now(), 'u', $3)`, htx, raw[0].id, s1.id)).toMatch(/23505[\s\S]*\(supersedes_id\)/)
  })

  it('HP09: a cooperative with no plugin drafts and publishes; another cooperative cannot read its snapshot', async () => {
    const htx = (await prisma.htxProfile.create({ data: { name: 'HTX hpdi zero', address: 'x', crop_types: [], enabled_packs: [], htx_code: `HZ${run.slice(-6)}` } })).id
    const other = await newHtx()
    expect((await prisma.htxProfile.findUniqueOrThrow({ where: { id: htx } })).enabled_packs).toEqual([])
    const a = await repo.startCollecting(htx, 'u1')
    await expect(repo.putResponse(htx, a.id, response('u1'))).resolves.toEqual({ rowVersion: 2 })
    const s = await repo.publish(htx, a.id, 2, snapshot())
    expect(s).toMatchObject({ htxProfileId: htx, assessmentId: a.id, respondentCount: 1 })
    const id = (s as { id: string }).id
    await expect(repo.snapshotById(htx, id)).resolves.toMatchObject({ id })
    await expect(repo.snapshotById(other, id)).resolves.toBeNull()
    await expect(repo.latestSnapshot(other)).resolves.toBeNull()
    // The other cooperative can neither answer nor publish this assessment id.
    await expect(repo.putResponse(other, a.id, response('u9'))).resolves.toBe('not_found')
    await expect(repo.publish(other, a.id, 2, snapshot())).resolves.toBe('not_found')
  })

  it('snapshot FK refuses another cooperative\'s assessment id (composite FK)', async () => {
    const [htx, other] = [await newHtx(), await newHtx()]
    const a = await repo.startCollecting(htx, 'u1')
    expect(await attempt(
      `INSERT INTO core.assessment_snapshots (htx_profile_id, assessment_id, mode, mini_method_id, formula_method_id, p_tenths, d_tenths, i_tenths, h_tenths, level, answers, responses, respondent_count, input_hash, data_status, assessed_at, published_by)
       VALUES ($1, $2, 'mini', 'hpdi-mini@1.0.0', 'hpdi-formula@1.0.0', 200, 100, 100, 600, 2, '{}', '{}', 0, '${'d'.repeat(64)}', 'synthetic', now(), 'u')`, other, a.id)).toMatch(/assessment_snapshots_assessment_fkey|foreign key/i)
  })
  // WP03-05 (HP09). Turns red if a snapshot read stops being filtered by the cooperative. The empty `enabled_packs` list is the column default; the case shows it changes nothing (no product code reads it here).
  it('HP09: a cooperative with enabled_packs = [] drafts and closes a round; another cooperative reads its snapshot id as nothing', async () => {
    const { HpdiMiniAssessmentUseCase } = require('@/application/hpdi/HpdiMiniAssessmentUseCase')
    const htx = (await prisma.htxProfile.create({ data: { name: 'HTX hp09', address: 'x', crop_types: [], enabled_packs: [], htx_code: `HQ${String(counter++).padStart(2, '0')}${run.slice(-6)}` } })).id
    const other = await newHtx()
    expect((await prisma.htxProfile.findUnique({ where: { id: htx }, select: { enabled_packs: true } }))!.enabled_packs).toEqual([])
    const useCase = new HpdiMiniAssessmentUseCase(repo)
    const who = { htxProfileId: htx, userId: 'hp09-manager', role: 'manager' as const }
    const { assessmentId, rowVersion } = await useCase.start(who)
    const answered = await useCase.putResponse(who, assessmentId, { P: 20, D: 10, I: 10 })
    expect((await useCase.getState(who)).draft).toMatchObject({ assessmentId, respondentCount: 1 })
    const closed = await useCase.submit(who, assessmentId, { P: 20, D: 10, I: 10 }, answered.rowVersion)
    expect(rowVersion).toBe(1)
    expect(closed).toMatchObject({ scores: { H: 60, P: 20, D: 10, I: 10 }, level: 2, isOfficialScore: false })
    await expect(repo.snapshotById(htx, closed.snapshotId)).resolves.toMatchObject({ id: closed.snapshotId, htxProfileId: htx })
    await expect(repo.snapshotById(other, closed.snapshotId)).resolves.toBeNull()
    await expect(repo.latestSnapshot(other)).resolves.toBeNull()
    await expect(useCase.snapshotForExport({ ...who, htxProfileId: other }, closed.snapshotId)).rejects.toBeInstanceOf(errors.NotFoundError)
    expect((await useCase.getState({ ...who, htxProfileId: other })).latest).toBeNull()
  })

  // WP03-05. Turns red if BOTH the `status = 'collecting'` and the `row_version` guards leave the close UPDATE (the loser then rewrites the published row and hits its trigger), if the loser's answer stops being ASSESSMENT_CLOSED, or if a second snapshot is written.
  // It does NOT catch removing only one of those two guards: the other still makes the loser's UPDATE match nothing, so it is still answered closed.
  // The overlap is forced: a held FOR UPDATE makes both closes wait on the lock before either can commit.
  // Explicit 30 s timeout: the forced overlap needs two lock waits on CI, and the barrier's own 15 s deadline must fire before Jest's.
  it('two managers close the same round at once: exactly one snapshot, one winner, the other gets ASSESSMENT_CLOSED', async () => {
    const { HpdiMiniAssessmentUseCase } = require('@/application/hpdi/HpdiMiniAssessmentUseCase')
    const useCase = new HpdiMiniAssessmentUseCase(repo)
    const htx = await newHtx()
    const first = { htxProfileId: htx, userId: 'race-a', role: 'manager' as const }
    const second = { htxProfileId: htx, userId: 'race-b', role: 'manager' as const }
    const { assessmentId } = await useCase.start(first)
    const { rowVersion } = await useCase.putResponse(first, assessmentId, { P: 20, D: 10, I: 10 })

    // The holder is a Prisma interactive transaction: it keeps one pooled connection (the pool is widened in beforeAll) and no `pg` client is installed.
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let locked!: () => void
    const holding = new Promise<void>((resolve) => { locked = resolve })
    let holderPid = 0
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM core.assessments WHERE id = $1 FOR UPDATE', assessmentId)
      holderPid = (await tx.$queryRawUnsafe<{ pid: number }[]>('SELECT pg_backend_pid() AS pid'))[0].pid
      locked()
      await gate
    }, { timeout: 60_000, maxWait: 10_000 })
    let settled: PromiseSettledResult<{ snapshotId: string }>[]
    let both: Promise<PromiseSettledResult<{ snapshotId: string }>[]> = Promise.resolve([])
    try {
      await Promise.race([holding, holder]) // a holder that fails before it holds the lock rejects here instead of hanging the case
      both = Promise.allSettled([
        useCase.submit(first, assessmentId, { P: 20, D: 10, I: 10 }, rowVersion),
        useCase.submit(second, assessmentId, { P: 30, D: 0, I: 0 }, rowVersion),
      ])
      // Our two closes only: running the close statement, waiting on a lock, and blocked by the holder or by a backend that the holder blocks
      // (the second waiter on a row waits for the first waiter's tuple lock, so its direct blocker is the first waiter, not the holder).
      const barrierSql = `SELECT count(*)::int AS n FROM pg_stat_activity a
        WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
          AND a.query LIKE '%UPDATE core.assessments%' AND a.query LIKE '%status = ''published''%'
          AND ($1::int = ANY(pg_blocking_pids(a.pid))
            OR EXISTS (SELECT 1 FROM unnest(pg_blocking_pids(a.pid)) AS b(pid) WHERE $1::int = ANY(pg_blocking_pids(b.pid))))`
      const deadline = Date.now() + 15_000 // shorter than the Jest timeout of this case, so a red run names its own cause
      let waiting = 0
      while (waiting < 2) {
        if (Date.now() > deadline) {
          let seen: string
          try {
            seen = JSON.stringify(await prisma.$queryRawUnsafe(
              'SELECT pid, wait_event_type, wait_event, pg_blocking_pids(pid)::text AS blocked_by, left(query, 120) AS query FROM pg_stat_activity WHERE datname = current_database() ORDER BY pid'))
          } catch (error) {
            seen = `unavailable (${String(error)})`
          }
          throw new Error(`the overlap was not reached: ${waiting} of 2 closes waited behind holder pid ${holderPid} after 15 s; pg_stat_activity: ${seen}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
        waiting = (await prisma.$queryRawUnsafe<{ n: number }[]>(barrierSql, holderPid))[0].n
      }
      release()
      settled = await both
    } finally {
      // Every path ends the holder: the gate opens, the closes settle (allSettled never rejects), then the transaction commits.
      release()
      await both
      await holder
    }
    const won = settled.filter((r) => r.status === 'fulfilled')
    const lost = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(won).toHaveLength(1)
    expect(lost).toHaveLength(1)
    expect(lost[0].reason).toBeInstanceOf(errors.ConflictError)
    expect(lost[0].reason.code).toBe('ASSESSMENT_CLOSED')
    const rows = await prisma.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM core.assessment_snapshots WHERE htx_profile_id = $1', htx)
    expect(rows[0].n).toBe(1)
    const latest = await repo.latestSnapshot(htx)
    expect(latest!.id).toBe((won[0] as PromiseFulfilledResult<{ snapshotId: string }>).value.snapshotId)
  }, 30_000)

  // WP03-05. Turns red if the export route stops asking the repository with the session's cooperative, or if the CSV starts to carry a respondent's or a reviewer's user id.
  it('the export route with the real repository: foreign snapshot 404, own snapshot 200, no user id in the CSV', async () => {
    const { HpdiMiniAssessmentUseCase } = require('@/application/hpdi/HpdiMiniAssessmentUseCase')
    const exportRoute = require('@/app/api/assessments/hpdi-mini/snapshots/[id]/export.csv/route')
    const { requireTenant } = require('@/lib/api/tenant')
    const [htx, other] = [await newHtx(), await newHtx()]
    const ids = { manager: 'zq-mgr-7f3k1', officer: 'zq-off-2h9d4', accountant: 'zq-acc-5j8w6' }
    const useCase = new HpdiMiniAssessmentUseCase(repo)
    const who = { htxProfileId: htx, userId: ids.manager, role: 'manager' as const }
    const { assessmentId } = await useCase.start(who)
    await useCase.putResponse({ ...who, userId: ids.officer, role: 'officer' }, assessmentId, { P: 10, D: 10, I: 10 })
    await useCase.putResponse({ ...who, userId: ids.accountant, role: 'accountant' }, assessmentId, { P: 30, D: 0, I: 0 })
    const { rowVersion } = await useCase.putResponse(who, assessmentId, { P: 20, D: 10, I: 10 })
    const { snapshotId } = await useCase.submit(who, assessmentId, { P: 20, D: 10, I: 10 }, rowVersion)

    const before = process.env.DXOS_HPDI_ASSESSMENT
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    const get = (id: string) => exportRoute.GET(new Request(`http://x/api/assessments/hpdi-mini/snapshots/${id}/export.csv`), { params: Promise.resolve({ id }) })
    try {
      requireTenant.mockResolvedValue({ userId: 'zq-mgr-other-1', role: 'manager', htxCode: 'OT', htxProfileId: other })
      const foreign = await get(snapshotId)
      expect(foreign.status).toBe(404)
      expect((await foreign.json()).error.code).toBe('NOT_FOUND')
      const missing = await get('00000000-0000-4000-8000-000000000000')
      expect(missing.status).toBe(404)

      requireTenant.mockResolvedValue({ userId: ids.manager, role: 'manager', htxCode: 'OW', htxProfileId: htx })
      const own = await get(snapshotId)
      expect(own.status).toBe(200)
      expect(own.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
      expect(own.headers.get('Content-Disposition')).toMatch(/^attachment; filename="hpdi-mini-\d{4}-\d{2}-\d{2}\.csv"$/)
      const body = await own.text()
      expect(body).toContain('hpdi-mini@1.0.0')
      expect(body).toContain('Người trả lời 3')
      for (const id of [...Object.values(ids), htx, other, snapshotId, assessmentId]) expect(body).not.toContain(id)
    } finally {
      if (before === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
      else process.env.DXOS_HPDI_ASSESSMENT = before
    }
  })
})

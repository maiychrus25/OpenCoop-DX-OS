/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when HPDI_ASSESSMENT_TEST_DATABASE_URL is set:
//   HPDI_ASSESSMENT_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/hpdi-mini-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Published rows and snapshots cannot be deleted, so each test works
// in its own new cooperative and the rows stay. Refusals are tried inside a transaction that always rolls back.

export {}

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
    process.env.DATABASE_URL = url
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
})

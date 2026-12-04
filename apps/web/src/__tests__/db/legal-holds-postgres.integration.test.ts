/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when LEGAL_HOLD_TEST_DATABASE_URL is set:
//   LEGAL_HOLD_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/legal-holds-postgres.integration.test.ts
// It never runs in the normal suite, which has no database.
// Its rows are permanent: a legal hold cannot be deleted, so every run leaves its cooperatives and holds behind. Use a throwaway database.

export {}

const url = process.env.LEGAL_HOLD_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('LEGAL_HOLD_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('legal holds on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository

  const run = String(Date.now())
  const ids = { a: '', b: '' }
  const scope = (htxId: string, scopeType: 'lot' | 'htx' | 'household' = 'lot', scopeId = 'lot-1') => ({ htxId, scopeType, scopeId })
  const place = (htxId: string, scopeType: 'lot' | 'htx' | 'household', scopeId: string, reason = 'Tranh chấp') =>
    repo.placeHold({ htxId, scopeType, scopeId, reason, placedBy: 'u1' })

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaLegalHoldRepository } = require('@/infrastructure/db/governance/PrismaLegalHoldRepository')
    repo = new PrismaLegalHoldRepository(prisma)
    const make = (tag: string) => prisma.htxProfile.create({ data: { name: `HTX ${tag}`, address: 'x', crop_types: [], htx_code: `LH${tag}${run.slice(-5)}` } })
    ids.a = (await make('A')).id
    ids.b = (await make('B')).id
  })

  afterAll(async () => { await prisma.$disconnect() })

  it('an exact hold holds that scope and no other scope id', async () => {
    await place(ids.a, 'lot', 'lot-exact')
    await expect(repo.isHeld(scope(ids.a, 'lot', 'lot-exact'))).resolves.toBe(true)
    await expect(repo.isHeld(scope(ids.a, 'lot', 'lot-other'))).resolves.toBe(false)
    await expect(repo.isHeld(scope(ids.a, 'household', 'lot-exact'))).resolves.toBe(false)
  })

  it('a cooperative-wide hold holds every scope of that cooperative and never another cooperative', async () => {
    await place(ids.b, 'htx', '*')
    await expect(repo.isHeld(scope(ids.b, 'lot', 'anything'))).resolves.toBe(true)
    await expect(repo.isHeld(scope(ids.b, 'household', 'anything'))).resolves.toBe(true)
    // Cooperative A has no hold on 'anything'; B's wildcard must not reach it.
    await expect(repo.isHeld(scope(ids.a, 'lot', 'anything'))).resolves.toBe(false)
  })

  it('release stops the hold but keeps the row with released_by and released_at', async () => {
    const hold = await place(ids.a, 'household', 'hh-release')
    await expect(repo.isHeld(scope(ids.a, 'household', 'hh-release'))).resolves.toBe(true)
    const released = await repo.releaseHold({ id: hold.id, htxId: ids.a, releasedBy: 'u2' })
    expect(released).toMatchObject({ id: hold.id, releasedBy: 'u2' })
    expect(released?.releasedAt).toBeInstanceOf(Date)
    await expect(repo.isHeld(scope(ids.a, 'household', 'hh-release'))).resolves.toBe(false)
    const row = await prisma.legalHold.findUnique({ where: { id: hold.id } })
    expect(row).toMatchObject({ released_by: 'u2' })
    expect(row?.released_at).toBeInstanceOf(Date)
    // A second release finds no active row.
    await expect(repo.releaseHold({ id: hold.id, htxId: ids.a, releasedBy: 'u3' })).resolves.toBeNull()
  })

  it('release with the wrong cooperative id returns null and leaves the row unchanged', async () => {
    const hold = await place(ids.a, 'lot', 'lot-wrong-htx')
    await expect(repo.releaseHold({ id: hold.id, htxId: ids.b, releasedBy: 'u2' })).resolves.toBeNull()
    const row = await prisma.legalHold.findUnique({ where: { id: hold.id } })
    expect(row).toMatchObject({ released_by: null, released_at: null })
    await expect(repo.isHeld(scope(ids.a, 'lot', 'lot-wrong-htx'))).resolves.toBe(true)
  })

  it('two active holds on one scope are allowed, and releasing one keeps the scope held', async () => {
    const first = await place(ids.a, 'lot', 'lot-twice', 'Vụ việc 1')
    await place(ids.a, 'lot', 'lot-twice', 'Vụ việc 2')
    await repo.releaseHold({ id: first.id, htxId: ids.a, releasedBy: 'u2' })
    await expect(repo.isHeld(scope(ids.a, 'lot', 'lot-twice'))).resolves.toBe(true)
  })

  const insert = (over: { scope_type?: string; scope_id?: string; reason?: string; released_by?: string | null; released_at?: Date | null }) =>
    prisma.legalHold.create({ data: { htx_profile_id: ids.a, scope_type: 'lot', scope_id: 'x', reason: 'r', placed_by: 'u1', ...over } })

  it('the database refuses a blank reason, an unknown scope type, an empty scope id and half a release', async () => {
    await expect(insert({ reason: '   ' })).rejects.toThrow(/legal_holds_reason_check/)
    await expect(insert({ scope_type: 'farm' })).rejects.toThrow(/legal_holds_scope_type_check/)
    await expect(insert({ scope_id: '' })).rejects.toThrow(/legal_holds_scope_id_check/)
    await expect(insert({ released_by: 'u2' })).rejects.toThrow(/legal_holds_release_pair_check/)
    await expect(insert({ released_at: new Date() })).rejects.toThrow(/legal_holds_release_pair_check/)
  })

  it("the database allows the whole-cooperative scope only as ('htx', '*')", async () => {
    await expect(insert({ scope_type: 'htx', scope_id: 'x' })).rejects.toThrow(/legal_holds_htx_scope_check/)
    await expect(insert({ scope_type: 'lot', scope_id: '*' })).rejects.toThrow(/legal_holds_wildcard_scope_check/)
  })

  it('the repository refuses the same two shapes before the database', async () => {
    await expect(place(ids.a, 'htx', 'x')).rejects.toMatchObject({ code: 'LEGAL_HOLD_SCOPE_INVALID' })
    await expect(place(ids.a, 'lot', '*')).rejects.toMatchObject({ code: 'LEGAL_HOLD_SCOPE_INVALID' })
  })

  it('the database allows only the release of an active hold, with every other column unchanged', async () => {
    const hold = await place(ids.a, 'lot', 'lot-rewrite')
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET reason = 'khác' WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET metadata = '{"a":1}' WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET htx_profile_id = ${ids.b} WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    // A release that also edits the reason is refused too.
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET released_by = 'u2', released_at = now(), reason = 'khác' WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    await expect(repo.releaseHold({ id: hold.id, htxId: ids.a, releasedBy: 'u2' })).resolves.toMatchObject({ releasedBy: 'u2', reason: 'Tranh chấp' })
    // Released: it cannot be re-opened, released again, or edited.
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET released_by = NULL, released_at = NULL WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET released_by = 'u3', released_at = now() WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    await expect(prisma.$executeRaw`UPDATE core.legal_holds SET reason = 'khác' WHERE id = ${hold.id}`).rejects.toThrow(/only the release/)
    expect(await prisma.legalHold.findUnique({ where: { id: hold.id } })).toMatchObject({ reason: 'Tranh chấp', released_by: 'u2', htx_profile_id: ids.a })
  })

  it('the database refuses DELETE and TRUNCATE of holds, and a cooperative with holds cannot be deleted', async () => {
    const hold = await place(ids.a, 'lot', 'lot-no-delete')
    await expect(prisma.$executeRaw`DELETE FROM core.legal_holds WHERE id = ${hold.id}`).rejects.toThrow(/never deleted/)
    // A plain TRUNCATE is stopped first by the foreign key of core.data_subject_requests, which Postgres checks before any trigger fires.
    await expect(prisma.$executeRawUnsafe('TRUNCATE core.legal_holds')).rejects.toThrow(/referenced in a foreign key constraint/)
    // These two get past the foreign-key check, so the hold table's own truncate trigger (legal_holds_no_truncate) answers, listed first.
    // Each runs in a transaction that is always rolled back: were the guard missing, nothing would be truncated for good.
    const refusedInTransaction = (sql: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(sql)
        throw new Error('NOT REFUSED')
      })
    await expect(refusedInTransaction('TRUNCATE core.legal_holds CASCADE')).rejects.toThrow(/legal_holds rows are never deleted/)
    await expect(refusedInTransaction('TRUNCATE core.legal_holds, core.data_subject_requests')).rejects.toThrow(/legal_holds rows are never deleted/)
    // The guard cannot vanish behind the foreign key: the BEFORE TRUNCATE trigger exists and is enabled (tgtype bit 32 = TRUNCATE).
    const guard = await prisma.$queryRaw<{ tgenabled: string; truncates: boolean }[]>`
      SELECT t.tgenabled::text AS tgenabled, (t.tgtype & 32) = 32 AS truncates FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'core' AND c.relname = 'legal_holds' AND t.tgname = 'legal_holds_no_truncate' AND NOT t.tgisinternal`
    expect(guard).toEqual([{ tgenabled: 'O', truncates: true }])
    await expect(prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ${ids.a}`).rejects.toThrow(/legal_holds_htx_profile_id_fkey/)
    await expect(prisma.legalHold.findUnique({ where: { id: hold.id } })).resolves.not.toBeNull()
  })
})

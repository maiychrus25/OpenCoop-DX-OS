/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when METRICS_TEST_DATABASE_URL is set:
//   METRICS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/dq-quarantine-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. The items cannot be deleted, so they stay (run-unique ids, nothing else reads
// them). Refusals are tried inside a transaction that always rolls back.

import * as fs from 'fs'
import * as path from 'path'

export {}

const url = process.env.METRICS_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

const MIGRATION = path.join(__dirname, '../../../prisma/migrations/20261204072000_dq_quarantine_and_immutable_snapshots/migration.sql')
// The rollback of the migration header, statement by statement. A test asserts the file says exactly this.
const ROLLBACK = [
  'DROP TABLE core.dq_quarantine_items',
  'DROP FUNCTION core.dq_quarantine_items_guard()',
  `DELETE FROM public._prisma_migrations WHERE migration_name = '20261204072000_dq_quarantine_and_immutable_snapshots'`,
]

maybe('data quality quarantine on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/domain/data-quality/ports/DataQualityIssueRepository').DataQualityIssueRepository
  const run = String(Date.now())
  const A = { htx: '' }
  const B = { htx: '' }
  let seq = 0
  const record = () => `rec-${run}-${++seq}`

  const issue = (htx: string, over: Partial<import('@/domain/data-quality/ports/DataQualityIssueRepository').NewDataQualityIssue> = {}) => ({
    htx_profile_id: htx, rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER' as const, source_table: 'core.metric_observations', source_record_id: record(),
    data_status: 'real' as const, owner_role: 'manager' as const, detail: { source_hash: 'h1' }, ...over,
  })
  const status = async (id: string) => (await prisma.$queryRawUnsafe<{ status: string; exclude_from_kpi: boolean }[]>(`SELECT status, exclude_from_kpi FROM core.dq_quarantine_items WHERE id = '${id}'`))[0]

  // Runs statements inside a transaction that always rolls back; returns the database's message of the first one that failed, or null.
  class Rollback extends Error {}
  async function attempt(...sql: string[]): Promise<string | null> {
    let outcome: string | null = null
    try {
      await prisma.$transaction(async (tx) => {
        try {
          for (const statement of sql) await tx.$executeRawUnsafe(statement)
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
  const rawInsert = (htx: string, extra: Record<string, string> = {}) => {
    const row: Record<string, string> = {
      id: `gen_random_uuid()::text`, htx_profile_id: `'${htx}'`, rule_id: `'DQ-VAL-06'`, severity: `'P0_BLOCKER'`, source_table: `'t'`, source_record_id: `'${record()}'`,
      data_status: `'real'`, status: `'OPEN'`, owner_role: `'manager'`, exclude_from_kpi: 'true', detected_at: 'now()', ...extra,
    }
    return `INSERT INTO core.dq_quarantine_items (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).join(', ')})`
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaDataQualityIssueRepository } = require('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository')
    repo = new PrismaDataQualityIssueRepository()
    A.htx = (await prisma.htxProfile.create({ data: { name: 'HTX dq A', address: 'x', crop_types: [], htx_code: `DA${run.slice(-5)}` } })).id
    B.htx = (await prisma.htxProfile.create({ data: { name: 'HTX dq B', address: 'x', crop_types: [], htx_code: `DB${run.slice(-5)}` } })).id
  })

  afterAll(async () => { await prisma.$disconnect() })

  it('files one open item per key, a second file is a no-op', async () => {
    const first = issue(A.htx)
    const one = await repo.file(first)
    const two = await repo.file(first)
    expect(one.filed).toBe(true)
    expect(two).toEqual({ filed: false, id: one.id })
    expect(await status(one.id)).toEqual({ status: 'OPEN', exclude_from_kpi: true })
    expect(await repo.openFor(A.htx, first.source_table, [first.source_record_id])).toEqual([{ id: one.id, rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER' }])
    // The same record under another rule, or in another cooperative, is another item; a P1 item keeps its figure in the KPI.
    expect((await repo.file({ ...first, rule_id: 'DQ-VAL-07' })).filed).toBe(true)
    expect((await repo.file({ ...first, htx_profile_id: B.htx })).filed).toBe(true)
    const warn = await repo.file(issue(A.htx, { rule_id: 'DQ-FRESH-06', severity: 'P1_WARN' }))
    expect(await status(warn.id)).toEqual({ status: 'OPEN', exclude_from_kpi: false })
  })

  it('allows a new OPEN item after the previous is RESOLVED', async () => {
    const first = issue(A.htx)
    const one = await repo.file(first)
    const closed = await repo.resolve(A.htx, one.id, 'u-res', 'RESOLVED', 'source re-read and matches', 'obs-1')
    expect(closed).toMatchObject({ status: 'RESOLVED', exclude_from_kpi: false, resolved_by_id: 'u-res', resolution_ref: 'obs-1' })
    const again = await repo.file(first)
    expect(again.filed).toBe(true)
    expect(again.id).not.toBe(one.id)
    // A second resolution of the closed item finds nothing to close.
    expect(await repo.resolve(A.htx, one.id, 'u-res', 'DISMISSED', 'a second closing note', null)).toBeNull()
  })

  it('refuses DELETE and TRUNCATE', async () => {
    const { id } = await repo.file(issue(A.htx))
    expect(await attempt(`DELETE FROM core.dq_quarantine_items WHERE id = '${id}'`)).toMatch(/never deleted/)
    expect(await attempt('TRUNCATE core.dq_quarantine_items')).toMatch(/never deleted/)
  })

  it('refuses a change of rule_id, source_record_id, htx_profile_id', async () => {
    const { id } = await repo.file(issue(A.htx))
    for (const set of [`rule_id = 'DQ-VAL-07'`, `source_record_id = 'other'`, `htx_profile_id = '${B.htx}'`, `severity = 'P1_WARN', exclude_from_kpi = false`]) {
      expect(await attempt(`UPDATE core.dq_quarantine_items SET ${set} WHERE id = '${id}'`)).toMatch(/only the status and its resolution columns may change/)
    }
  })

  it('refuses RESOLVED to OPEN and a second resolution', async () => {
    const { id } = await repo.file(issue(A.htx))
    await repo.resolve(A.htx, id, 'u-res', 'RESOLVED', 'checked against the source', null)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'OPEN', exclude_from_kpi = true, resolved_at = NULL, resolved_by_id = NULL, resolution_note = NULL WHERE id = '${id}'`)).toMatch(/cannot move from RESOLVED to OPEN/)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'DISMISSED', resolution_note = 'a different closing note' WHERE id = '${id}'`)).toMatch(/cannot move from RESOLVED to DISMISSED/)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET resolution_note = 'a rewritten closing note' WHERE id = '${id}'`)).toMatch(/only the status and its resolution columns may change|cannot move from RESOLVED to RESOLVED/)
  })

  it('refuses RESOLVED without a 10-character note', async () => {
    const { id } = await repo.file(issue(A.htx))
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'RESOLVED', exclude_from_kpi = false, resolved_at = now(), resolved_by_id = 'u', resolution_note = 'too short' WHERE id = '${id}'`)).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'RESOLVED', exclude_from_kpi = false, resolved_at = now(), resolved_by_id = 'u', resolution_note = '          ' WHERE id = '${id}'`)).toMatch(/dq_quarantine_items_check/)
    expect(await status(id)).toEqual({ status: 'OPEN', exclude_from_kpi: true })
  })

  it('refuses exclude_from_kpi that disagrees with severity and status', async () => {
    expect(await attempt(rawInsert(A.htx, { exclude_from_kpi: 'false' }))).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(rawInsert(A.htx, { severity: `'P1_WARN'`, exclude_from_kpi: 'true' }))).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(rawInsert(A.htx))).toBeNull()
    expect(await attempt(rawInsert(A.htx, { rule_id: `'DQ-XYZ-01'` }))).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(rawInsert(A.htx, { owner_role: `'data_steward'` }))).toMatch(/dq_quarantine_items_check/)
  })

  it('writes the acknowledgement once and an audit row with actor user:<id> on resolve', async () => {
    const { id } = await repo.file(issue(A.htx))
    const ack = await repo.acknowledge(A.htx, id, 'u-ack')
    expect(ack).toMatchObject({ status: 'ACKNOWLEDGED', exclude_from_kpi: true, acknowledged_by_id: 'u-ack' })
    expect(await repo.acknowledge(A.htx, id, 'u-other')).toBeNull()
    // The open key still holds while acknowledged.
    expect((await repo.file({ ...issue(A.htx), source_record_id: (await repo.list(A.htx, ['manager'], 'ACKNOWLEDGED', 50, null)).items.find((i) => i.id === id)!.source_record_id })).filed).toBe(false)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'RESOLVED', exclude_from_kpi = false, resolved_at = now(), resolved_by_id = 'u', resolution_note = 'long enough note', acknowledged_by_id = 'forger' WHERE id = '${id}'`)).toMatch(/acknowledgement is written once/)
    const resolved = await repo.resolve(A.htx, id, 'u-res', 'DISMISSED', 'known and accepted by the manager', null)
    expect(resolved).toMatchObject({ status: 'DISMISSED', acknowledged_by_id: 'u-ack', resolved_by_id: 'u-res', exclude_from_kpi: false })
    const events = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit.events WHERE table_name = 'dq_quarantine_items' AND row_id = ${id} AND op = 'UPDATE' AND actor = 'user:u-res'`
    expect(Number(events[0].n)).toBe(1)
  })

  it('an OPEN row with an acknowledgement is refused', async () => {
    expect(await attempt(rawInsert(A.htx, { acknowledged_at: 'now()', acknowledged_by_id: `'u'` }))).toMatch(/dq_quarantine_items_check/)
    const { id } = await repo.file(issue(A.htx))
    expect(await attempt(`UPDATE core.dq_quarantine_items SET acknowledged_at = now(), acknowledged_by_id = 'u' WHERE id = '${id}'`)).toMatch(/cannot move from OPEN to OPEN/)
  })

  it('an open row with a resolution_ref is refused', async () => {
    expect(await attempt(rawInsert(A.htx, { resolution_ref: `'x'` }))).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(rawInsert(A.htx, { resolution_note: `'a long enough note'` }))).toMatch(/dq_quarantine_items_check/)
  })

  it('a note of ten tabs is refused', async () => {
    const { id } = await repo.file(issue(A.htx))
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'RESOLVED', exclude_from_kpi = false, resolved_at = now(), resolved_by_id = 'u', resolution_note = repeat(chr(9), 10) WHERE id = '${id}'`)).toMatch(/dq_quarantine_items_check/)
    expect(await attempt(`UPDATE core.dq_quarantine_items SET status = 'RESOLVED', exclude_from_kpi = false, resolved_at = now(), resolved_by_id = 'u', resolution_note = repeat(chr(10), 12) WHERE id = '${id}'`)).toMatch(/dq_quarantine_items_check/)
  })

  it('a limit of 0 is raised to 1 instead of failing', async () => {
    await repo.file(issue(A.htx))
    const page = await repo.list(A.htx, ['manager'], null, 0, null)
    expect(page.items).toHaveLength(1)
    expect(page.next_cursor).toBe(page.items[0].id)
  })

  it('lists only the caller\'s cooperative and roles, newest first, with a cursor', async () => {
    const own = await repo.file(issue(A.htx, { rule_id: 'DQ-COMP-01', severity: 'P2_INFO', owner_role: 'accountant' }))
    const foreign = await repo.file(issue(B.htx))
    const all = await repo.list(A.htx, ['manager', 'accountant', 'officer'], 'OPEN', 1000, null)
    expect(all.items.every((i) => i.htx_profile_id === A.htx && i.status === 'OPEN')).toBe(true)
    expect(all.items.map((i) => i.id)).toContain(own.id)
    expect(all.items.map((i) => i.id)).not.toContain(foreign.id)
    expect((await repo.list(A.htx, ['officer'], null, 50, null)).items).toEqual([])
    expect((await repo.list(A.htx, ['accountant'], 'OPEN', 1000, null)).items.map((i) => i.id)).toContain(own.id)
    // Another cooperative cannot acknowledge or resolve it.
    expect(await repo.acknowledge(B.htx, own.id, 'u')).toBeNull()
    expect(await repo.resolve(B.htx, own.id, 'u', 'RESOLVED', 'not your cooperative', null)).toBeNull()
    const page1 = await repo.list(A.htx, ['manager', 'accountant'], null, 2, null)
    expect(page1.items).toHaveLength(2)
    expect(page1.next_cursor).toBe(page1.items[1].id)
    const page2 = await repo.list(A.htx, ['manager', 'accountant'], null, 2, page1.next_cursor)
    expect(page2.items.map((i) => i.id)).not.toContain(page1.items[0].id)
    expect(page2.items.map((i) => i.id)).not.toContain(page1.items[1].id)
  })

  it('finds open items by the prefix of their record id, of the caller\'s cooperative only, and a % or _ is not a wildcard', async () => {
    const at = (tail: string) => `leaf.net_kg@1|${tail}`
    const filed = async (htx: string, id: string, over: Partial<import('@/domain/data-quality/ports/DataQualityIssueRepository').NewDataQualityIssue> = {}) => (await repo.file(issue(htx, { source_table: 'pfx.table', source_record_id: `${id}-${run}`, ...over }))).id
    const a1 = await filed(A.htx, at('htx|1'))
    const a2 = await filed(A.htx, at('htx|2'), { rule_id: 'DQ-VAL-07' })
    await filed(A.htx, at('htx2|1'))
    await filed(B.htx, at('htx|1'))
    const underscore = await filed(A.htx, at('h_x|1'))
    await filed(A.htx, at('hox|1'))
    const percent = await filed(A.htx, at('50%|1'))
    await filed(A.htx, at('500|1'))
    const acknowledged = await filed(A.htx, at('htx|3'))
    await repo.acknowledge(A.htx, acknowledged, 'u-ack')
    const closed = await filed(A.htx, at('htx|4'))
    await repo.resolve(A.htx, closed, 'u-res', 'RESOLVED', 'closed before the lookup', null)
    const found = async (htx: string, prefix: string) => (await repo.openWithPrefix(htx, 'pfx.table', prefix)).map((i) => i.id).sort()
    expect(await found(A.htx, 'leaf.net_kg@1|htx|')).toEqual([a1, a2, acknowledged].sort())
    expect(await found(B.htx, 'leaf.net_kg@1|htx|')).toHaveLength(1)
    expect(await found(A.htx, 'leaf.net_kg@1|h_x|')).toEqual([underscore])
    expect(await found(A.htx, 'leaf.net_kg@1|50%|')).toEqual([percent])
    expect(await found(A.htx, 'leaf.net_kg@1|h%')).toEqual([])
    expect(await found(A.htx, 'other.table@1|')).toEqual([])
    expect((await repo.openWithPrefix(A.htx, 'pfx.table', 'leaf.net_kg@1|htx|')).every((i) => i.source_record_id.startsWith('leaf.net_kg@1|htx|'))).toBe(true)
  })

  it('gets an item of the cooperative only, in any status', async () => {
    const { id } = await repo.file(issue(A.htx))
    expect(await repo.get(A.htx, id)).toMatchObject({ id, status: 'OPEN', htx_profile_id: A.htx })
    expect(await repo.get(B.htx, id)).toBeNull()
    expect(await repo.get(A.htx, `missing-${run}`)).toBeNull()
    await repo.resolve(A.htx, id, 'u-get', 'RESOLVED', 'closed for the get test', null)
    expect(await repo.get(A.htx, id)).toMatchObject({ status: 'RESOLVED', resolved_by_id: 'u-get' })
  })

  it('resolve writes both the row audit and the dq.issue.* event, with actor user:<id>, and the note stays out of the event', async () => {
    const note = `a private note of staff ${run}`
    const done = await repo.file(issue(A.htx))
    const shut = await repo.file(issue(A.htx, { rule_id: 'DQ-FRESH-06', severity: 'P1_WARN' }))
    await repo.resolve(A.htx, done.id, 'u-ev', 'RESOLVED', note, 'INC-7')
    await repo.resolve(A.htx, shut.id, 'u-ev', 'DISMISSED', note, null)
    const events = (id: string, op: string) => prisma.$queryRaw<{ actor: string; new_data: Record<string, unknown>; text: string }[]>`
      SELECT actor, new_data, new_data::text AS text FROM audit.events WHERE op = ${op} AND row_id = ${id}`
    const resolved = await events(done.id, 'dq.issue.resolved')
    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({ actor: 'user:u-ev', new_data: { rule_id: 'DQ-VAL-06', actor: 'user:u-ev', ref: 'INC-7' } })
    expect(resolved[0].text).not.toContain(note)
    const dismissed = await events(shut.id, 'dq.issue.dismissed')
    expect(dismissed).toHaveLength(1)
    expect(dismissed[0].new_data).toMatchObject({ rule_id: 'DQ-FRESH-06', ref: null })
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit.events WHERE table_name = 'dq_quarantine_items' AND row_id = ${done.id} AND op = 'UPDATE' AND actor = 'user:u-ev'`
    expect(Number(rows[0].n)).toBe(1)
    // A failed resolve (already closed) writes no event.
    expect(await repo.resolve(A.htx, done.id, 'u-ev', 'RESOLVED', note, null)).toBeNull()
    expect(await events(done.id, 'dq.issue.resolved')).toHaveLength(1)
  })

  it('the note is in the row and in no audit event of the item, the row UPDATE event included', async () => {
    const marker = `staff-note-marker-${run}`
    const { id } = await repo.file(issue(A.htx))
    await repo.acknowledge(A.htx, id, 'u-red')
    await repo.resolve(A.htx, id, 'u-red', 'RESOLVED', `${marker} names a customer`, 'INC-9')
    const stored = await prisma.$queryRaw<{ resolution_note: string }[]>`SELECT resolution_note FROM core.dq_quarantine_items WHERE id = ${id}`
    expect(stored[0].resolution_note).toBe(`${marker} names a customer`)
    const events = await prisma.$queryRaw<{ table_name: string | null; op: string; text: string; new_data: Record<string, unknown> | null }[]>`
      SELECT table_name, op, (coalesce(old_data::text, '') || coalesce(new_data::text, '')) AS text, new_data FROM audit.events WHERE row_id = ${id} ORDER BY id`
    // The row events (insert, acknowledge, resolve) and the named event are all there, and none holds the note.
    expect(events.filter((e) => e.table_name === 'dq_quarantine_items').map((e) => e.op)).toEqual(['INSERT', 'UPDATE', 'UPDATE'])
    expect(events.some((e) => e.op === 'dq.issue.resolved')).toBe(true)
    for (const e of events) expect(e.text).not.toContain(marker)
    const last = events.filter((e) => e.table_name === 'dq_quarantine_items').pop()!
    expect(last.new_data).toMatchObject({ status: 'RESOLVED', resolution_note: '<redacted>' })
  })

  it('a concurrent second resolve gets 409, not a second write', async () => {
    const { ResolveDataQualityIssueUseCase } = require('@/application/data-quality/DataQualityIssueUseCases')
    const { id } = await repo.file(issue(A.htx))
    const actor = { htxProfileId: A.htx, userId: 'u-race', role: 'manager' }
    const useCase = new ResolveDataQualityIssueUseCase(repo)
    const results = await Promise.allSettled([
      useCase.execute(actor, id, { outcome: 'RESOLVED', note: 'first of two at once', ref: null }),
      useCase.execute(actor, id, { outcome: 'DISMISSED', note: 'second of two at once', ref: null }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(failed.reason).toMatchObject({ code: 'DQ_ISSUE_CLOSED' })
    const events = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit.events WHERE op IN ('dq.issue.resolved', 'dq.issue.dismissed') AND row_id = ${id}`
    expect(Number(events[0].n)).toBe(1)
    const stored = await prisma.$queryRaw<{ resolution_note: string }[]>`SELECT resolution_note FROM core.dq_quarantine_items WHERE id = ${id}`
    expect(stored[0].resolution_note).toMatch(/of two at once/)
  })

  describe('rollback', () => {
    it('the migration header says exactly the rollback SQL the test runs', () => {
      const header = fs.readFileSync(MIGRATION, 'utf8').split('\nBEGIN;\n')[0]
      const commented = header.split('\n').filter((l) => l.startsWith('--   ')).map((l) => l.slice(5))
      expect(commented).toEqual(['BEGIN;', ...ROLLBACK.map((s) => `${s};`), 'COMMIT;'])
    })

    it('the documented rollback SQL runs inside a transaction and the Wave 4 observation reader statements still run after it', async () => {
      const present = `SELECT to_regclass('core.dq_quarantine_items') IS NOT NULL AS present`
      const counts = `SELECT (SELECT count(*) FROM core.metric_definitions) AS defs,
        (SELECT count(*) FROM core.metric_observations o WHERE NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)) AS obs`
      let seen: { before: unknown; after: unknown; presentBefore: boolean; presentAfter: boolean } | null = null
      class Roll extends Error {}
      try {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`)
          const before = (await tx.$queryRawUnsafe<{ defs: bigint; obs: bigint }[]>(counts))[0]
          const presentBefore = (await tx.$queryRawUnsafe<{ present: boolean }[]>(present))[0].present
          for (const statement of ROLLBACK) await tx.$executeRawUnsafe(statement)
          // The reader statements of the observation repository and the writer's lookups, as they are after a rollback.
          const after = (await tx.$queryRawUnsafe<{ defs: bigint; obs: bigint }[]>(counts))[0]
          const presentAfter = (await tx.$queryRawUnsafe<{ present: boolean }[]>(present))[0].present
          seen = { before: { defs: Number(before.defs), obs: Number(before.obs) }, after: { defs: Number(after.defs), obs: Number(after.obs) }, presentBefore, presentAfter }
          throw new Roll('always roll back')
        })
      } catch (error) {
        if (!(error instanceof Roll)) throw error
      }
      expect(seen).not.toBeNull()
      expect(seen!.presentBefore).toBe(true)
      expect(seen!.presentAfter).toBe(false)
      expect(seen!.after).toEqual(seen!.before)
      // Rolled back: the table and its trigger are still there.
      expect((await prisma.$queryRawUnsafe<{ present: boolean }[]>(present))[0].present).toBe(true)
    })
  })
})

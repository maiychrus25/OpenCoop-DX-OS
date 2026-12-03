/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql and then every migration, and only when
// DOCUMENT_LABEL_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it):
//   DOCUMENT_LABEL_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/document-labels-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Cooperatives and keys carry a per-run suffix.

import { readFileSync } from 'fs'
import { join } from 'path'
import { LIFECYCLE_MIGRATION, LIFECYCLE_ROLLBACK, lifecycleStatementsOf } from '../fixtures/document-lifecycle-rollback.fixture'

export {}

const url = process.env.DOCUMENT_LABEL_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('DOCUMENT_LABEL_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

const MIGRATION = '20261203160000_document_labels'
// The rollback of row W3-30 (docs/masterplan/wave3/PR-breakdown.md), statement by statement.
const ROLLBACK = [
  'DROP TABLE core.document_labels',
  'DROP TYPE core.document_classification',
  `DELETE FROM public._prisma_migrations WHERE migration_name = '${MIGRATION}'`,
]

maybe('document labels on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let setDocumentLabel: typeof import('@/infrastructure/db/document/PrismaDocumentLabelRepository').setDocumentLabel
  let loadDocumentLabels: typeof import('@/infrastructure/db/document/PrismaDocumentLabelRepository').loadDocumentLabels

  const run = String(Date.now()).slice(-8)
  const A = `DLA${run}`
  const B = `DLB${run}`
  const fileName = `contract-${run}.pdf`
  const keyOf = (htx: string, name = fileName) => `para/${htx}/Projects/${name}`

  const rowsOf = (htx: string, key: string) =>
    prisma.$queryRaw<{ id: string; classification: string; labeled_by: string }[]>`
      SELECT id, classification::text AS classification, labeled_by FROM core.document_labels WHERE htx_code = ${htx} AND object_key = ${key}`
  const eventsOf = (rowId: string) =>
    prisma.$queryRaw<{ actor: string; row_id: string; new_data: Record<string, unknown> }[]>`
      SELECT actor, row_id, new_data FROM audit.events WHERE op = 'document.classification.changed' AND row_id = ${rowId} ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    ;({ setDocumentLabel, loadDocumentLabels } = require('@/infrastructure/db/document/PrismaDocumentLabelRepository'))
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('gives one row and one audit event per real change, and none for the same label again', async () => {
    const key = keyOf(A)
    await setDocumentLabel(A, key, 'SECRET', 'user-1')
    await setDocumentLabel(A, key, 'PUBLIC', 'user-2')
    const rows = await rowsOf(A, key)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ classification: 'PUBLIC', labeled_by: 'user-2' })

    const events = await eventsOf(rows[0].id)
    expect(events).toHaveLength(2)

    await setDocumentLabel(A, key, 'PUBLIC', 'user-3')
    expect(await eventsOf(rows[0].id)).toHaveLength(2)
    expect((await rowsOf(A, key))[0].labeled_by).toBe('user-2')
  })

  it('records the actor, the previous level and the row id, and neither the key nor the file name', async () => {
    const key = keyOf(A, `second-${run}.pdf`)
    await setDocumentLabel(A, key, 'INTERNAL', 'user-1')
    await setDocumentLabel(A, key, 'SECRET', 'user-2')
    const [row] = await rowsOf(A, key)
    const [created, changed] = await eventsOf(row.id)

    expect(created.actor).toBe('user:user-1')
    expect(created.new_data).toEqual({ htx_code: A, classification: 'INTERNAL', previous_classification: null, label_id: row.id })
    expect(changed.actor).toBe('user:user-2')
    expect(changed.row_id).toBe(row.id)
    expect(changed.new_data).toEqual({ htx_code: A, classification: 'SECRET', previous_classification: 'INTERNAL', label_id: row.id })
    for (const event of [created, changed]) {
      expect(JSON.stringify(event)).not.toContain(key)
      expect(JSON.stringify(event)).not.toContain(`second-${run}`)
      expect(JSON.stringify(event)).not.toContain('.pdf')
    }
  })

  it('refuses a second row for the same cooperative and object key', async () => {
    const key = keyOf(A, `unique-${run}.pdf`)
    await setDocumentLabel(A, key, 'INTERNAL', 'user-1')
    await expect(prisma.$executeRaw`
      INSERT INTO core.document_labels (id, htx_code, object_key, classification, labeled_by, updated_at)
      VALUES (${`dup-${run}`}, ${A}, ${key}, 'SECRET'::core.document_classification, 'user-1', CURRENT_TIMESTAMP)`).rejects.toThrow(/23505/)
    expect(await rowsOf(A, key)).toHaveLength(1)
  })

  it('does not read or change the label of another cooperative', async () => {
    const key = keyOf(A, `shared-name-${run}.pdf`)
    await setDocumentLabel(A, key, 'SECRET', 'user-1')
    expect((await loadDocumentLabels(B, [key])).size).toBe(0)
    expect((await loadDocumentLabels(A, [key])).get(key)).toBe('SECRET')

    const [rowA] = await rowsOf(A, key)
    await setDocumentLabel(B, key, 'PUBLIC', 'user-9')
    expect((await loadDocumentLabels(A, [key])).get(key)).toBe('SECRET')
    expect((await loadDocumentLabels(B, [key])).get(key)).toBe('PUBLIC')
    expect(await eventsOf(rowA.id)).toHaveLength(1)
    const [rowB] = await rowsOf(B, key)
    expect(rowB.id).not.toBe(rowA.id)
    expect((await eventsOf(rowB.id))[0].new_data).toMatchObject({ htx_code: B, previous_classification: null })
  })

  // Deterministic: the first writer holds the per-file lock and has inserted the first label in a transaction that is still open. Without
  // the lock the second writer would read "no row" and record a null previous level; with it, it waits and sees the first writer's level.
  it('makes a second first-label writer wait for the first and record the first one\'s level as its previous level', async () => {
    const key = keyOf(A, `lock-${run}.pdf`)
    let second: Promise<void> = Promise.resolve()
    let secondDone = false
    let waited = false
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${A}/${key}`}, 0))`
      await tx.$executeRaw`
        INSERT INTO core.document_labels (id, htx_code, object_key, classification, labeled_by, updated_at)
        VALUES (${`first-${run}`}, ${A}, ${key}, 'SECRET'::core.document_classification, 'user-1', CURRENT_TIMESTAMP)`
      second = setDocumentLabel(A, key, 'PUBLIC', 'user-2').then(() => { secondDone = true })
      await new Promise((resolve) => setTimeout(resolve, 500))
      waited = !secondDone
    }, { timeout: 30000 })
    await second

    expect(waited).toBe(true)
    const [row] = await rowsOf(A, key)
    expect(row.classification).toBe('PUBLIC')
    const events = await eventsOf(row.id)
    expect(events).toHaveLength(1)
    expect(events[0].new_data).toMatchObject({ classification: 'PUBLIC', previous_classification: 'SECRET' })
  })

  // Last on purpose: the DDL below holds a lock on core.document_labels until the transaction is rolled back at the end.
  it('rolls back and applies again the migration inside a transaction that is never committed', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', MIGRATION, 'migration.sql'), 'utf8')
    // The file opens its own BEGIN and COMMIT, which would end the surrounding transaction.
    const up = sql.split('\n').filter((line) => !line.startsWith('--')).join('\n').split(';').map((s) => s.trim())
      .filter((s) => s && s !== 'BEGIN' && s !== 'COMMIT')
    expect(up).toHaveLength(3)

    // core.documents.classification depends on the type, so while the lifecycle tables exist their rollback comes first
    // (the label migration cannot be rolled back before the lifecycle one), and both are applied again in order.
    const lifecycleSql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', LIFECYCLE_MIGRATION, 'migration.sql'), 'utf8')
    const hasLifecycle = (await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('core.documents')::text AS t`)[0].t !== null

    const before = Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM core.document_labels`)[0].n)
    const rollback = new Error('rolled back on purpose')
    const seen: Record<string, unknown> = {}
    await expect(prisma.$transaction(async (tx) => {
      if (hasLifecycle) for (const statement of LIFECYCLE_ROLLBACK) await tx.$executeRawUnsafe(statement)
      for (const statement of ROLLBACK.slice(0, 2)) await tx.$executeRawUnsafe(statement)
      seen.migrationRowsDeleted = await tx.$executeRawUnsafe(ROLLBACK[2])
      seen.tableGone = (await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('core.document_labels')::text AS t`)[0].t
      seen.typeGone = (await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regtype('core.document_classification')::text AS t`)[0].t

      for (const statement of up) await tx.$executeRawUnsafe(statement)
      if (hasLifecycle) for (const statement of lifecycleStatementsOf(lifecycleSql)) await tx.$executeRawUnsafe(statement)
      await tx.$executeRaw`
        INSERT INTO core.document_labels (id, htx_code, object_key, classification, labeled_by, updated_at)
        VALUES (${`again-${run}`}, ${A}, 'k', 'SECRET'::core.document_classification, 'u', CURRENT_TIMESTAMP)`
      // pg_indexes names the schema, so the check does not depend on the connection's search path.
      seen.indexRows = (await tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_indexes WHERE schemaname = 'core' AND tablename = 'document_labels' AND indexname = 'document_labels_htx_code_object_key_key'`)[0].n
      throw rollback
    }, { timeout: 30000 })).rejects.toBe(rollback)

    expect({ ...seen, indexRows: Number(seen.indexRows) }).toEqual({ migrationRowsDeleted: 1, tableGone: null, typeGone: null, indexRows: 1 })
    // Nothing of it survived: the table, its rows and the migration record are as they were.
    expect(Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM core.document_labels`)[0].n)).toBe(before)
    expect(Number((await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM public._prisma_migrations WHERE migration_name = ${MIGRATION}`)[0].n)).toBe(1)
  })
})

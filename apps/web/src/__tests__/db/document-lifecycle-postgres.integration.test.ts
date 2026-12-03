/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql and then every migration, and only when
// DOCUMENT_LIFECYCLE_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it):
//   DOCUMENT_LIFECYCLE_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/document-lifecycle-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Cooperatives and ids carry a per-run suffix.

import { readFileSync } from 'fs'
import { join } from 'path'

export {}

const url = process.env.DOCUMENT_LIFECYCLE_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('DOCUMENT_LIFECYCLE_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

const MIGRATION = '20261204063500_document_lifecycle'
const TABLES = ['document_spaces', 'documents', 'document_versions', 'document_publications', 'document_rag_phase_requests', 'document_rag_phase_changes']
// The rollback in the header of the migration, statement by statement (the constraint of documents that names versions goes first).
const ROLLBACK = [
  'DROP TABLE core.document_rag_phase_changes',
  'DROP TABLE core.document_rag_phase_requests',
  'DROP TABLE core.document_publications',
  'ALTER TABLE core.documents DROP CONSTRAINT documents_current_version_id_id_fkey, DROP CONSTRAINT documents_derived_from_version_id_htx_profile_id_fkey',
  'DROP TABLE core.document_versions',
  'DROP TABLE core.documents',
  'DROP TABLE core.document_spaces',
  'DROP FUNCTION core.document_versions_guard()',
  'DROP FUNCTION core.document_append_only_guard()',
  ...['document_zone', 'document_kind', 'document_state', 'document_space_status', 'document_review_state', 'document_publication_action', 'document_rag_phase', 'document_rag_request_status']
    .map((name) => `DROP TYPE core.${name}`),
  `DELETE FROM public._prisma_migrations WHERE migration_name = '${MIGRATION}'`,
]

/** Splits the migration into statements; a `$$` body may hold semicolons, so a statement ends at a `;` only outside one. */
function statementsOf(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  for (const line of sql.split('\n')) {
    if (line.trimStart().startsWith('--')) continue
    current += `${line}\n`
    if (line.trimEnd().endsWith(';') && (current.match(/\$\$/g) ?? []).length % 2 === 0) {
      statements.push(current.trim().replace(/;$/, ''))
      current = ''
    }
  }
  return statements.filter((statement) => statement && statement !== 'BEGIN' && statement !== 'COMMIT')
}

maybe('document lifecycle on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  const run = String(Date.now()).slice(-8)
  let n = 0
  const id = (tag: string) => `${tag}-${run}-${++n}`
  const sha = (c: string) => c.repeat(64)

  let htxA: string
  let htxB: string

  const space = (htx: string, zone = 'AREAS') => {
    const spaceId = id('sp')
    return prisma.$executeRaw`
      INSERT INTO core.document_spaces (id, htx_profile_id, zone, name, slug, owner_user_id, due_on, created_by_id)
      VALUES (${spaceId}, ${htx}, ${zone}::core.document_zone, 'n', ${spaceId}, 'owner', ${zone === 'PROJECTS' ? '2027-01-01' : null}::date, 'owner')`.then(() => spaceId)
  }
  const doc = async (htx: string, spaceId: string | null = null) => {
    const docId = id('doc')
    await prisma.$executeRaw`
      INSERT INTO core.documents (id, htx_profile_id, space_id, zone, title, created_by_id)
      VALUES (${docId}, ${htx}, ${spaceId}, 'AREAS'::core.document_zone, 't', 'creator')`
    return docId
  }
  const version = async (htx: string, docId: string, no = 1, state = 'DRAFT', createdBy = 'author') => {
    const versionId = id('ver')
    const hashed = state !== 'DRAFT' && state !== 'REJECTED'
    await prisma.$executeRaw`
      INSERT INTO core.document_versions (id, document_id, htx_profile_id, version_no, storage_key, file_name, content_type, review_state, created_by_id, sha256, size_bytes, etag)
      VALUES (${versionId}, ${docId}, ${htx}, ${no}, ${`para/x/_store/${versionId}`}, 'a.pdf', 'application/pdf', ${state}::core.document_review_state, ${createdBy},
              ${hashed ? sha('a') : null}, ${hashed ? 10 : null}::bigint, ${hashed ? 'e' : null})`
    return versionId
  }
  const publication = (htx: string, docId: string, versionId: string | null, key: string, action = 'PUBLISH') => prisma.$executeRaw`
    INSERT INTO core.document_publications (id, document_id, htx_profile_id, version_id, action, actor_id, idempotency_key, request_hash)
    VALUES (${id('pub')}, ${docId}, ${htx}, ${versionId}, ${action}::core.document_publication_action, 'm', ${key}, ${sha('b')})`
  const rejects = (promise: Promise<unknown>, pattern: RegExp) => expect(promise).rejects.toThrow(pattern)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    htxA = (await prisma.htxProfile.create({ data: { name: 'A', address: 'x', crop_types: [], htx_code: `DLA${run}` } })).id
    htxB = (await prisma.htxProfile.create({ data: { name: 'B', address: 'x', crop_types: [], htx_code: `DLB${run}` } })).id
  })
  afterAll(async () => { await prisma.$disconnect() })

  describe('composite keys stop a pointer to another document or cooperative', () => {
    it('refuses a document in a space of another cooperative', async () => {
      const spaceOfB = await space(htxB)
      await rejects(doc(htxA, spaceOfB), /foreign key|violates/i)
      await doc(htxB, spaceOfB)
    })

    it('refuses a version that names a document of another cooperative', async () => {
      const docA = await doc(htxA)
      await rejects(version(htxB, docA), /foreign key|violates/i)
      await version(htxA, docA)
    })

    it('refuses an effective version that belongs to another document, or to a document of another cooperative', async () => {
      const docA1 = await doc(htxA)
      const docA2 = await doc(htxA)
      const docB = await doc(htxB)
      const versionOfA2 = await version(htxA, docA2, 1, 'APPROVED')
      const versionOfB = await version(htxB, docB, 1, 'APPROVED')
      await rejects(prisma.$executeRaw`UPDATE core.documents SET current_version_id = ${versionOfA2} WHERE id = ${docA1}`, /foreign key|violates/i)
      await rejects(prisma.$executeRaw`UPDATE core.documents SET current_version_id = ${versionOfB} WHERE id = ${docA1}`, /foreign key|violates/i)
      const own = await version(htxA, docA1, 1, 'APPROVED')
      await prisma.$executeRaw`UPDATE core.documents SET current_version_id = ${own} WHERE id = ${docA1}`
    })

    it('refuses a promotion source that is a version of another cooperative', async () => {
      const docA = await doc(htxA)
      const docB = await doc(htxB)
      const versionOfB = await version(htxB, docB)
      await rejects(prisma.$executeRaw`UPDATE core.documents SET derived_from_version_id = ${versionOfB} WHERE id = ${docA}`, /foreign key|violates/i)
    })

    it('refuses a publication that names a version of another document', async () => {
      const docA1 = await doc(htxA)
      const docA2 = await doc(htxA)
      const versionOfA2 = await version(htxA, docA2, 1, 'APPROVED')
      await rejects(publication(htxA, docA1, versionOfA2, id('k')), /foreign key|violates/i)
      await publication(htxA, docA2, versionOfA2, id('k'))
    })

    it('refuses to delete a cooperative, a document or a space that something points at', async () => {
      const spaceId = await space(htxA)
      const docId = await doc(htxA, spaceId)
      await rejects(prisma.$executeRaw`DELETE FROM core.document_spaces WHERE id = ${spaceId}`, /foreign key|violates/i)
      await rejects(prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ${htxA}`, /foreign key|violates/i)
      await version(htxA, docId)
      await rejects(prisma.$executeRaw`DELETE FROM core.documents WHERE id = ${docId}`, /foreign key|violates/i)
    })

    it('keeps one adoption of a flat key per cooperative', async () => {
      const key = id('para/x/Areas/a.md')
      const first = await doc(htxA)
      await prisma.$executeRaw`
        INSERT INTO core.document_versions (id, document_id, htx_profile_id, version_no, storage_key, adopted_from_key, file_name, content_type, created_by_id)
        VALUES (${id('ver')}, ${first}, ${htxA}, 1, ${id('k')}, ${key}, 'a.md', 'text/markdown', 'u')`
      const second = await doc(htxA)
      await rejects(prisma.$executeRaw`
        INSERT INTO core.document_versions (id, document_id, htx_profile_id, version_no, storage_key, adopted_from_key, file_name, content_type, created_by_id)
        VALUES (${id('ver')}, ${second}, ${htxA}, 1, ${id('k')}, ${key}, 'a.md', 'text/markdown', 'u')`, /unique|duplicate/i)
    })
  })

  describe('versions are immutable', () => {
    it('never changes storage_key, document, cooperative, number or author', async () => {
      const docId = await doc(htxA)
      const versionId = await version(htxA, docId)
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET storage_key = 'para/x/other' WHERE id = ${versionId}`, /immutable/i)
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET version_no = 9 WHERE id = ${versionId}`, /immutable/i)
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET created_by_id = 'someone' WHERE id = ${versionId}`, /immutable/i)
    })

    it('writes sha256 and size_bytes once and never changes them after that', async () => {
      const docId = await doc(htxA)
      const versionId = await version(htxA, docId)
      await prisma.$executeRaw`UPDATE core.document_versions SET sha256 = ${sha('a')}, size_bytes = 10, etag = 'e1' WHERE id = ${versionId}`
      await prisma.$executeRaw`UPDATE core.document_versions SET sha256 = ${sha('a')}, size_bytes = 10, etag = 'e2' WHERE id = ${versionId}`
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET sha256 = ${sha('c')} WHERE id = ${versionId}`, /immutable/i)
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET size_bytes = 11 WHERE id = ${versionId}`, /immutable/i)
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET sha256 = NULL WHERE id = ${versionId}`, /immutable/i)
    })

    it('is never deleted', async () => {
      const versionId = await version(htxA, await doc(htxA))
      await rejects(prisma.$executeRaw`DELETE FROM core.document_versions WHERE id = ${versionId}`, /append-only/i)
    })

    it('cannot go to review or be approved without a server-side hash', async () => {
      const versionId = await version(htxA, await doc(htxA))
      await rejects(prisma.$executeRaw`UPDATE core.document_versions SET review_state = 'SUBMITTED'::core.document_review_state WHERE id = ${versionId}`, /hashed_check|check constraint/i)
    })
  })

  describe('nobody approves their own version', () => {
    it('refuses a reviewer who is the author, with one manager as with many', async () => {
      const versionId = await version(htxA, await doc(htxA), 1, 'SUBMITTED', 'manager-1')
      await rejects(prisma.$executeRaw`
        UPDATE core.document_versions SET review_state = 'APPROVED'::core.document_review_state, reviewed_by_id = 'manager-1' WHERE id = ${versionId}`, /no_self_review|check constraint/i)
      await prisma.$executeRaw`
        UPDATE core.document_versions SET review_state = 'APPROVED'::core.document_review_state, reviewed_by_id = 'manager-2' WHERE id = ${versionId}`
    })

    it('has no self_approved column', async () => {
      const rows = await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = 'core' AND table_name = 'document_versions' AND column_name = 'self_approved'`
      expect(Number(rows[0].n)).toBe(0)
    })
  })

  describe('publications and phase changes are append-only', () => {
    it('refuses to update or delete a publication', async () => {
      const docId = await doc(htxA)
      const versionId = await version(htxA, docId, 1, 'APPROVED')
      const key = id('k')
      await publication(htxA, docId, versionId, key)
      await rejects(prisma.$executeRaw`UPDATE core.document_publications SET note = 'x' WHERE document_id = ${docId}`, /append-only/i)
      await rejects(prisma.$executeRaw`DELETE FROM core.document_publications WHERE document_id = ${docId}`, /append-only/i)
    })

    it('keeps one publication per document and idempotency key, and a withdrawal has no version', async () => {
      const docId = await doc(htxA)
      const versionId = await version(htxA, docId, 1, 'APPROVED')
      const key = id('k')
      await publication(htxA, docId, versionId, key)
      await rejects(publication(htxA, docId, versionId, key), /unique|duplicate/i)
      await rejects(publication(htxA, docId, versionId, id('k'), 'WITHDRAW'), /action_check|check constraint/i)
      await publication(htxA, docId, null, id('k'), 'WITHDRAW')
    })

    const request = async (htx: string, to = 'B', by = 'm1', status = 'APPROVED') => {
      const requestId = id('req')
      await prisma.$executeRaw`
        INSERT INTO core.document_rag_phase_requests (id, htx_profile_id, to_phase, status, requested_by_id, difference)
        VALUES (${requestId}, ${htx}, ${to}::core.document_rag_phase, ${status}::core.document_rag_request_status, ${by}, '{}'::jsonb)`
      return requestId
    }
    const change = (htx: string, requestId: string, from: string, to: string, by = 'm1', approver = 'm2') => prisma.$executeRaw`
      INSERT INTO core.document_rag_phase_changes (id, htx_profile_id, request_id, from_phase, to_phase, requested_by_id, requested_at, approved_by_id, difference)
      VALUES (${id('chg')}, ${htx}, ${requestId}, ${from}::core.document_rag_phase, ${to}::core.document_rag_phase, ${by}, now(), ${approver}, '{"entering":[],"leaving":[]}'::jsonb)`

    it('records a phase change only as one step, approved by someone other than the requester, and never edits it', async () => {
      const requestId = await request(htxA)
      await rejects(change(htxA, requestId, 'A', 'C'), /one_step_check|check constraint/i)
      await rejects(change(htxA, requestId, 'A', 'B', 'm1', 'm1'), /two_people_check|check constraint/i)
      await change(htxA, requestId, 'A', 'B')
      await rejects(change(htxA, requestId, 'B', 'C'), /unique|duplicate/i)
      await rejects(prisma.$executeRaw`UPDATE core.document_rag_phase_changes SET to_phase = 'C'::core.document_rag_phase WHERE request_id = ${requestId}`, /append-only/i)
      await rejects(prisma.$executeRaw`DELETE FROM core.document_rag_phase_changes WHERE request_id = ${requestId}`, /append-only/i)
    })

    it('allows one pending request per cooperative', async () => {
      await request(htxB, 'B', 'm1', 'PENDING')
      await rejects(request(htxB, 'B', 'm3', 'PENDING'), /unique|duplicate/i)
      await request(htxB, 'B', 'm3', 'SUPERSEDED')
    })
  })

  describe('the repository: publication, adoption and classification', () => {
    const repo = () => new (require('@/infrastructure/db/document/PrismaDocumentLifecycleRepository').PrismaDocumentLifecycleRepository)() as import('@/domain/document/ports/document-lifecycle.port').DocumentLifecyclePort
    const publish = (htx: string, documentId: string, versionId: string, expected: string | null, key: string, hash = sha('c')) =>
      repo().applyPublication({ htxProfileId: htx, documentId, versionId, action: 'PUBLISH', actorId: 'm', note: null, idempotencyKey: key, requestHash: hash, expectedCurrentVersionId: expected })

    it('two publishes with the same expected version: exactly one wins, the other is stale', async () => {
      const docId = await doc(htxA)
      const v1 = await version(htxA, docId, 1, 'APPROVED')
      const v2 = await version(htxA, docId, 2, 'APPROVED')
      const results = await Promise.all([publish(htxA, docId, v1, null, id('k')), publish(htxA, docId, v2, null, id('k'))])
      expect(results.map((r) => r.decision).sort()).toEqual(['apply', 'stale'])
      const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM core.document_publications WHERE document_id = ${docId}`
      expect(Number(rows[0].n)).toBe(1)
    })

    it('the same key replays the first result, and the same key with another hash is refused', async () => {
      const docId = await doc(htxA)
      const v1 = await version(htxA, docId, 1, 'APPROVED')
      const key = id('k')
      const first = await publish(htxA, docId, v1, null, key)
      expect(first.decision).toBe('apply')
      expect((await publish(htxA, docId, v1, null, key)).decision).toBe('replay')
      expect((await publish(htxA, docId, v1, null, key, sha('d'))).decision).toBe('key_reused')
    })

    it('a version that is not approved, or of another cooperative, is not published', async () => {
      const docId = await doc(htxA)
      const draft = await version(htxA, docId, 1, 'DRAFT')
      await rejects(publish(htxA, docId, draft, null, id('k')), /approved/i)
      await rejects(publish(htxB, docId, draft, null, id('k')), /not found/i)
    })

    it('a flat key is adopted once per cooperative, and a classification change leaves an audit event with both levels and the reason', async () => {
      const docId = id('adopt')
      const input = { htxProfileId: htxA, documentId: docId, zone: 'RESOURCES' as const, title: 't', ownerUserId: 'o', actorId: 'adopter', classification: 'INTERNAL' as const,
        storageKey: `para/x/_store/${docId}/v0001/a.md`, fromKey: `para/x/Resources/${run}/a.md`, fileName: 'a.md', contentType: 'text/markdown', sha256: sha('e'), sizeBytes: 5, etag: 'e' }
      expect(await repo().adoptDocument(input)).not.toBeNull()
      expect(await repo().adoptDocument({ ...input, documentId: id('adopt'), storageKey: `para/x/_store/${docId}/v0001/b.md` })).toBeNull()
      expect(await repo().setClassification({ htxProfileId: htxA, documentId: docId, actorId: 'm', classification: 'CONFIDENTIAL', aiAllowed: undefined, reason: 'wider than needed' })).toEqual({ previous: 'INTERNAL' })
      const events = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM audit.events WHERE op = 'document.classification.changed' AND row_id = ${docId} AND actor = 'user:m' AND new_data::text LIKE '%wider than needed%'`
      expect(Number(events[0].n)).toBeGreaterThanOrEqual(1)
    })
  })

  describe('the phase repository', () => {
    const phases = () => new (require('@/infrastructure/db/document/PrismaDocumentRagPhaseRepository').PrismaDocumentRagPhaseRepository)() as import('@/domain/document/ports/document-rag-phase.port').DocumentRagPhasePort
    const difference = (from: 'A' | 'B' | 'C', to: 'A' | 'B' | 'C') => ({ from, to, entering: [], leaving: [], legacy_files_entering: 0, legacy_files_leaving: 0 })
    let htxC: string
    beforeAll(async () => { htxC = (await prisma.htxProfile.create({ data: { name: 'C', address: 'x', crop_types: [], htx_code: `DLC${run}` } })).id })

    it('starts at A, supersedes an older pending request, and refuses the one who asked', async () => {
      expect(await phases().currentPhase(htxC)).toBe('A')
      const first = await phases().createRequest({ htxProfileId: htxC, toPhase: 'B', requestedById: 'm1', difference: difference('A', 'B') })
      const second = await phases().createRequest({ htxProfileId: htxC, toPhase: 'B', requestedById: 'm1', difference: difference('A', 'B') })
      expect((await phases().findRequest(htxC, first.id))?.status).toBe('SUPERSEDED')
      expect((await phases().pendingRequest(htxC))?.id).toBe(second.id)
      expect(await phases().approveRequest({ htxProfileId: htxC, requestId: second.id, approverId: 'm1', difference: difference('A', 'B') })).toBe('self_approval')
      expect(await phases().approveRequest({ htxProfileId: htxC, requestId: first.id, approverId: 'm2', difference: difference('A', 'B') })).toBe('not_pending')
      expect(await phases().approveRequest({ htxProfileId: htxB, requestId: second.id, approverId: 'm2', difference: difference('A', 'B') })).toBe('not_found')
    })

    it('an approval writes the change with both names and the difference, once; a second approval of it is refused', async () => {
      const [pending] = [await phases().pendingRequest(htxC)]
      const done = await phases().approveRequest({ htxProfileId: htxC, requestId: pending!.id, approverId: 'm2', difference: difference('A', 'B') })
      expect(done).toBe('approved')
      expect(await phases().currentPhase(htxC)).toBe('B')
      const [change] = await phases().history(htxC)
      expect(change).toMatchObject({ fromPhase: 'A', toPhase: 'B', requestedById: 'm1', approvedById: 'm2', difference: difference('A', 'B') })
      expect(await phases().approveRequest({ htxProfileId: htxC, requestId: pending!.id, approverId: 'm3', difference: difference('A', 'B') })).toBe('not_pending')
    })

    it('two approvals of requests for the same step: one wins and the other finds the step no longer adjacent or not pending', async () => {
      const toC = await phases().createRequest({ htxProfileId: htxC, toPhase: 'C', requestedById: 'm1', difference: difference('B', 'C') })
      const results = await Promise.all([
        phases().approveRequest({ htxProfileId: htxC, requestId: toC.id, approverId: 'm2', difference: difference('B', 'C') }),
        phases().approveRequest({ htxProfileId: htxC, requestId: toC.id, approverId: 'm3', difference: difference('B', 'C') }),
      ])
      expect(results.sort()).toEqual(['approved', 'not_pending'])
      expect(await phases().currentPhase(htxC)).toBe('C')
    })

    it('counts the labelled flat files of Areas and Resources that no managed document has adopted', async () => {
      const code = `DLC${run}`
      const label = (key: string, level: string) => prisma.$executeRaw`
        INSERT INTO core.document_labels (id, htx_code, object_key, classification, labeled_by, updated_at) VALUES (${id('lbl')}, ${code}, ${key}, ${level}::core.document_classification, 'm', CURRENT_TIMESTAMP)`
      await label(`para/${code}/Resources/a/x.md`, 'PUBLIC')
      await label(`para/${code}/Areas/a/y.md`, 'INTERNAL')
      await label(`para/${code}/Resources/a/secret.md`, 'SECRET')
      await label(`para/${code}/Projects/a/p.md`, 'PUBLIC')
      await label(`para/${code}/Areas/Journal/j.md`, 'PUBLIC')
      expect(await phases().countLabelledFlatFiles(code)).toBe(2)
    })
  })

  it('attaches the audit trigger to all six tables', async () => {
    const rows = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'core' AND t.tgname = 'dxos_audit_row' AND c.relname = ANY(${TABLES}::text[]) ORDER BY 1`
    expect(rows.map((row) => row.relname)).toEqual([...TABLES].sort())
  })

  // Last on purpose: the DDL below holds locks until the transaction is rolled back at the end.
  it('rolls back and applies again the migration inside a transaction that is never committed', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'migrations', MIGRATION, 'migration.sql'), 'utf8')
    const up = statementsOf(sql)
    expect(up.length).toBeGreaterThan(30)

    const count = async (table: string) => Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM core.${table}`))[0].n)
    const before = await count('document_versions')
    const rollback = new Error('rolled back on purpose')
    const seen: Record<string, unknown> = {}
    await expect(prisma.$transaction(async (tx) => {
      for (const statement of ROLLBACK.slice(0, -1)) await tx.$executeRawUnsafe(statement)
      expect(await tx.$executeRawUnsafe(ROLLBACK[ROLLBACK.length - 1])).toBe(1)
      seen.tablesGone = (await tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'core' AND tablename = ANY(${TABLES}::text[])`)[0].n.toString()
      seen.typeGone = (await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regtype('core.document_zone')::text AS t`)[0].t

      for (const statement of up) await tx.$executeRawUnsafe(statement)
      await tx.$executeRaw`
        INSERT INTO core.document_spaces (id, htx_profile_id, zone, name, slug, owner_user_id, created_by_id)
        VALUES (${`again-${run}`}, ${htxA}, 'AREAS'::core.document_zone, 'n', 's', 'o', 'o')`
      seen.tablesBack = (await tx.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_tables WHERE schemaname = 'core' AND tablename = ANY(${TABLES}::text[])`)[0].n.toString()
      throw rollback
    }, { timeout: 60000 })).rejects.toBe(rollback)

    expect(seen).toEqual({ tablesGone: '0', typeGone: null, tablesBack: '6' })
    // Nothing of it survived: the tables, their rows and the migration record are as they were.
    expect(await count('document_versions')).toBe(before)
    expect(Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM public._prisma_migrations WHERE migration_name = ${MIGRATION}`)[0].n)).toBe(1)
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { DocumentLevel } from '@/domain/document/document-classification'
import { effectiveDocumentLevel, isPublishableLevel, levelsSignableBy } from '@/domain/document/effective-level'
import type { DocumentKind, DocumentRecord, DocumentZone, ReviewState, VersionRecord } from '@/domain/document/document-lifecycle'
import type { CatalogRow, CloseSpaceInput, DocumentLifecyclePort, PublicationInput, PublicationOutcome, PublicationRow, SpaceRecord } from '@/domain/document/ports/document-lifecycle.port'
import { decidePublication } from '@/domain/document/publication-rules'
import { ConflictError, ForbiddenError, NotFoundError } from '@/domain/errors'
import { prisma } from '@/infrastructure/db/prisma.client'

type Tx = Prisma.TransactionClient

interface DocumentRow {
  id: string; htx_profile_id: string; space_id: string | null; zone: DocumentZone; title: string; doc_kind: DocumentKind
  classification: DocumentLevel; ai_allowed: boolean; owner_user_id: string | null; current_version_id: string | null
  state: DocumentRecord['state']; created_by_id: string
}
interface VersionRow {
  id: string; document_id: string; htx_profile_id: string; version_no: number; storage_key: string; file_name: string; content_type: string
  size_bytes: bigint | null; sha256: string | null; etag: string | null; review_state: ReviewState; created_by_id: string; created_at: Date; reviewed_by_id: string | null; adopted_from_key: string | null
}
interface PublicationDbRow {
  id: string; action: 'PUBLISH' | 'WITHDRAW'; version_id: string | null; previous_version_id: string | null; actor_id: string; at: Date; note: string | null
  request_hash: string; version_no: number | null
}

const DOCUMENT_COLUMNS = Prisma.sql`d.id, d.htx_profile_id, d.space_id, d.zone::text AS zone, d.title, d.doc_kind::text AS doc_kind,
  d.classification::text AS classification, d.ai_allowed, d.owner_user_id, d.current_version_id, d.state::text AS state, d.created_by_id`
const VERSION_COLUMNS = Prisma.sql`v.id, v.document_id, v.htx_profile_id, v.version_no, v.storage_key, v.file_name, v.content_type, v.size_bytes,
  v.sha256, v.etag, v.review_state::text AS review_state, v.created_by_id, v.created_at, v.reviewed_by_id, v.adopted_from_key`

const toDocument = (r: DocumentRow): DocumentRecord => ({
  id: r.id, htxProfileId: r.htx_profile_id, spaceId: r.space_id, zone: r.zone, title: r.title, docKind: r.doc_kind, classification: r.classification,
  aiAllowed: r.ai_allowed, ownerUserId: r.owner_user_id, currentVersionId: r.current_version_id, state: r.state, createdById: r.created_by_id,
})
const toVersion = (r: VersionRow): VersionRecord => ({
  id: r.id, documentId: r.document_id, htxProfileId: r.htx_profile_id, versionNo: r.version_no, storageKey: r.storage_key, fileName: r.file_name,
  contentType: r.content_type, sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes), sha256: r.sha256, etag: r.etag, reviewState: r.review_state,
  createdById: r.created_by_id, createdAt: r.created_at, reviewedById: r.reviewed_by_id, adoptedFromKey: r.adopted_from_key,
})
const toPublication = (r: PublicationDbRow): PublicationRow & { requestHash: string; versionNo: number | null } => ({
  id: r.id, action: r.action, versionId: r.version_id, previousVersionId: r.previous_version_id, actorId: r.actor_id, at: r.at, note: r.note,
  requestHash: r.request_hash.trim(), versionNo: r.version_no,
})

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  return error.code === 'P2002' || (error.code === 'P2010' && String((error.meta as { code?: string } | undefined)?.code) === '23505')
}

type Reader = Pick<Tx, '$queryRaw'>

/** Runs the writes in one transaction whose audit events (the row triggers) name the person who acted. */
async function asActor<T>(actorId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actorId}`}, true)`
    return work(tx)
  }, { timeout: 15000 })
}

/** The classification of the managed document that adopted each flat key (the label of an adopted file is superseded by it). */
export async function loadAdoptedLevels(htxCode: string, keys: string[]): Promise<ReadonlyMap<string, DocumentLevel>> {
  if (keys.length === 0) return new Map()
  const rows = await prisma.$queryRaw<{ adopted_from_key: string; classification: DocumentLevel }[]>`
    SELECT v.adopted_from_key, d.classification::text AS classification
      FROM core.document_versions v
      JOIN core.documents d ON d.id = v.document_id AND d.htx_profile_id = v.htx_profile_id
      JOIN core.htx_profiles h ON h.id = v.htx_profile_id
     WHERE h.htx_code = ${htxCode} AND v.adopted_from_key = ANY(${Array.from(new Set(keys))}::text[])`
  return new Map(rows.map((row) => [row.adopted_from_key, row.classification]))
}

/** Every flat key of the cooperative that a managed document holds a copy of, with that document's classification (the assistant reads these through the copy). */
export async function loadAllAdoptedLevels(htxCode: string, db: Reader = prisma): Promise<ReadonlyMap<string, DocumentLevel>> {
  const rows = await db.$queryRaw<{ adopted_from_key: string; classification: DocumentLevel }[]>`
    SELECT v.adopted_from_key, d.classification::text AS classification
      FROM core.document_versions v
      JOIN core.documents d ON d.id = v.document_id AND d.htx_profile_id = v.htx_profile_id
      JOIN core.htx_profiles h ON h.id = v.htx_profile_id
     WHERE h.htx_code = ${htxCode} AND v.adopted_from_key IS NOT NULL`
  return new Map(rows.map((row) => [row.adopted_from_key, row.classification]))
}

/** The catalogue of a cooperative; `db` is the global client, or the transaction that approves a phase change. */
export async function catalogRows(db: Reader, htxProfileId: string): Promise<CatalogRow[]> {
  const rows = await db.$queryRaw<(DocumentRow & {
    cur_no: number | null; cur_file: string | null; cur_type: string | null; cur_key: string | null; cur_etag: string | null; published_at: Date | null
    last_id: string | null; last_no: number | null; last_state: ReviewState | null; last_by: string | null
  })[]>`
    SELECT ${DOCUMENT_COLUMNS}, cv.version_no AS cur_no, cv.file_name AS cur_file, cv.content_type AS cur_type, cv.storage_key AS cur_key, cv.etag AS cur_etag,
           (SELECT max(p.at) FROM core.document_publications p WHERE p.document_id = d.id AND p.version_id = d.current_version_id AND p.action = 'PUBLISH'::core.document_publication_action) AS published_at,
           lv.id AS last_id, lv.version_no AS last_no, lv.review_state::text AS last_state, lv.created_by_id AS last_by
      FROM core.documents d
      LEFT JOIN core.document_versions cv ON cv.id = d.current_version_id AND cv.document_id = d.id
      LEFT JOIN LATERAL (SELECT id, version_no, review_state, created_by_id FROM core.document_versions WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) lv ON true
     WHERE d.htx_profile_id = ${htxProfileId} ORDER BY d.created_at, d.id`
  return rows.map((r) => ({
    id: r.id, title: r.title, zone: r.zone, docKind: r.doc_kind, classification: r.classification, aiAllowed: r.ai_allowed, state: r.state, spaceId: r.space_id,
    createdById: r.created_by_id,
    current: r.current_version_id && r.cur_key
      ? { versionId: r.current_version_id, versionNo: r.cur_no ?? 0, fileName: r.cur_file ?? '', contentType: r.cur_type ?? '', storageKey: r.cur_key, etag: r.cur_etag, publishedAt: r.published_at }
      : null,
    latest: r.last_id ? { versionId: r.last_id, versionNo: r.last_no ?? 0, reviewState: r.last_state ?? 'DRAFT', createdById: r.last_by ?? '' } : null,
  }))
}

export class PrismaDocumentLifecycleRepository implements DocumentLifecyclePort {
  async createSpace(input: Parameters<DocumentLifecyclePort['createSpace']>[0]): Promise<SpaceRecord> {
    try {
      return await asActor(input.actorId, async (tx) => {
        const [row] = await tx.$queryRaw<SpaceRecord[]>`
          INSERT INTO core.document_spaces (id, htx_profile_id, zone, name, slug, owner_user_id, due_on, created_by_id, updated_at)
          VALUES (${randomUUID()}, ${input.htxProfileId}, ${input.zone}::core.document_zone, ${input.name}, ${input.slug}, ${input.ownerUserId},
                  ${input.dueOn}::date, ${input.actorId}, CURRENT_TIMESTAMP)
          RETURNING id, htx_profile_id AS "htxProfileId", zone::text AS zone, name, slug, owner_user_id AS "ownerUserId", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", status::text AS status`
        return row
      })
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('SPACE_EXISTS', 'A space with this name already exists.')
      throw error
    }
  }

  async findSpace(htxProfileId: string, id: string): Promise<SpaceRecord | null> {
    const rows = await prisma.$queryRaw<SpaceRecord[]>`
      SELECT id, htx_profile_id AS "htxProfileId", zone::text AS zone, name, slug, owner_user_id AS "ownerUserId", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", status::text AS status
        FROM core.document_spaces WHERE id = ${id} AND htx_profile_id = ${htxProfileId}`
    return rows[0] ?? null
  }

  listSpaces(htxProfileId: string): Promise<SpaceRecord[]> {
    return prisma.$queryRaw<SpaceRecord[]>`
      SELECT id, htx_profile_id AS "htxProfileId", zone::text AS zone, name, slug, owner_user_id AS "ownerUserId", to_char(due_on, 'YYYY-MM-DD') AS "dueOn", status::text AS status
        FROM core.document_spaces WHERE htx_profile_id = ${htxProfileId} ORDER BY created_at, id`
  }

  async closeSpace(input: CloseSpaceInput): Promise<{ missing: string[] } | null> {
    return asActor(input.actorId, async (tx) => {
      // The cooperative row first (the order approval uses), shared: a phase approval measuring the difference waits for this change, and this waits for it.
      await tx.$executeRaw`SELECT 1 FROM core.htx_profiles WHERE id = ${input.htxProfileId} FOR SHARE`
      const [space] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM core.document_spaces WHERE id = ${input.spaceId} AND htx_profile_id = ${input.htxProfileId} FOR UPDATE`
      if (!space) throw new NotFoundError('Space not found')
      if (space.status !== 'ACTIVE') throw new ConflictError('SPACE_CLOSED', 'The space is already closed.')
      const open = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM core.documents WHERE space_id = ${input.spaceId} AND htx_profile_id = ${input.htxProfileId} AND state <> 'ARCHIVED'::core.document_state
         ORDER BY id FOR UPDATE`
      const decided = new Map(input.decisions.map((entry) => [entry.documentId, entry.decision]))
      const missing = open.filter(({ id }) => !decided.has(id)).map(({ id }) => id)
      if (missing.length > 0) return { missing }
      // Both decisions keep every version and every object: the document moves to ARCHIVES and is read-only there. A discard request
      // only leaves an audit event; nothing in this slice deletes (the retention policy and Legal Hold decide that later).
      for (const { id } of open) {
        await tx.$executeRaw`
          UPDATE core.documents SET zone = 'ARCHIVES'::core.document_zone, state = 'ARCHIVED'::core.document_state, archived_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = ${id} AND htx_profile_id = ${input.htxProfileId}`
        if (decided.get(id) === 'DISCARD_REQUEST') {
          await tx.$executeRaw`
            SELECT audit.record_event('web', 'document.discard.requested', ${id}, ${JSON.stringify({ space_id: input.spaceId, document_id: id })}::jsonb)`
        }
      }
      await tx.$executeRaw`
        UPDATE core.document_spaces SET status = 'CLOSED'::core.document_space_status, closed_at = CURRENT_TIMESTAMP, closed_by_id = ${input.actorId},
               close_note = ${input.note}, updated_at = CURRENT_TIMESTAMP WHERE id = ${input.spaceId} AND htx_profile_id = ${input.htxProfileId}`
      return null
    })
  }

  async createDocument(input: Parameters<DocumentLifecyclePort['createDocument']>[0]): Promise<DocumentRecord> {
    return asActor(input.actorId, async (tx) => {
      if (input.spaceId) {
        // Shares the row with closeSpace's FOR UPDATE: a document cannot join a space that is being closed, or is closed.
        const open = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM core.document_spaces WHERE id = ${input.spaceId} AND htx_profile_id = ${input.htxProfileId} AND status = 'ACTIVE'::core.document_space_status FOR SHARE`
        if (open.length === 0) throw new ConflictError('SPACE_CLOSED', 'Dự án đã đóng.')
      }
      const [row] = await tx.$queryRaw<DocumentRow[]>`
        INSERT INTO core.documents AS d (id, htx_profile_id, space_id, zone, title, doc_kind, classification, state, owner_user_id, created_by_id, updated_at)
        VALUES (${randomUUID()}, ${input.htxProfileId}, ${input.spaceId}, ${input.zone}::core.document_zone, ${input.title}, ${input.docKind}::core.document_kind,
                ${effectiveDocumentLevel({ managed: true, classification: input.classification })}::core.document_classification, ${input.state ?? 'ACTIVE'}::core.document_state, ${input.ownerUserId}, ${input.actorId}, CURRENT_TIMESTAMP)
        RETURNING ${DOCUMENT_COLUMNS}`
      return toDocument(row)
    })
  }

  async findDocument(htxProfileId: string, id: string): Promise<DocumentRecord | null> {
    const rows = await prisma.$queryRaw<DocumentRow[]>`SELECT ${DOCUMENT_COLUMNS} FROM core.documents d WHERE d.id = ${id} AND d.htx_profile_id = ${htxProfileId}`
    return rows[0] ? toDocument(rows[0]) : null
  }

  listCatalog(htxProfileId: string): Promise<CatalogRow[]> {
    return catalogRows(prisma, htxProfileId)
  }


  async setClassification(input: Parameters<DocumentLifecyclePort['setClassification']>[0]): Promise<{ previous: DocumentLevel } | null> {
    return asActor(input.actorId, async (tx) => {
      // The cooperative row first (the order approval uses), shared: a phase approval measuring the difference waits for this change, and this waits for it.
      await tx.$executeRaw`SELECT 1 FROM core.htx_profiles WHERE id = ${input.htxProfileId} FOR SHARE`
      const [before] = await tx.$queryRaw<{ level: DocumentLevel }[]>`
        SELECT classification::text AS level FROM core.documents WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId} FOR UPDATE`
      if (!before) return null
      await tx.$executeRaw`
        UPDATE core.documents SET classification = ${input.classification}::core.document_classification,
               ai_allowed = coalesce(${input.aiAllowed}::boolean, ai_allowed), updated_at = CURRENT_TIMESTAMP
         WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId}`
      if (before.level !== input.classification) {
        // The event itself holds levels, ids and the reason. (The row trigger on core.documents records the title, and the one on
        // core.document_versions records file_name and storage_key: the audit log is not free of names.)
        await tx.$executeRaw`
          SELECT audit.record_event('web', 'document.classification.changed', ${input.documentId},
            ${JSON.stringify({ htx_profile_id: input.htxProfileId, classification: input.classification, previous_classification: before.level, reason: input.reason })}::jsonb)`
      }
      return { previous: before.level }
    })
  }

  async createDraftVersion(input: Parameters<DocumentLifecyclePort['createDraftVersion']>[0]): Promise<VersionRecord | null> {
    return asActor(input.actorId, async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM core.documents WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId}
           AND state IN ('ACTIVE'::core.document_state, 'WITHDRAWN'::core.document_state) FOR UPDATE`
      if (locked.length === 0) return null
      const [{ next }] = await tx.$queryRaw<{ next: number }[]>`SELECT coalesce(max(version_no), 0) + 1 AS next FROM core.document_versions WHERE document_id = ${input.documentId}`
      const [row] = await tx.$queryRaw<VersionRow[]>`
        INSERT INTO core.document_versions AS v (id, document_id, htx_profile_id, version_no, storage_key, file_name, content_type, change_note, created_by_id, created_at)
        VALUES (${randomUUID()}, ${input.documentId}, ${input.htxProfileId}, ${next}, ${input.keyOf(next)}, ${input.fileName}, ${input.contentType}, ${input.changeNote}, ${input.actorId}, (${input.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
        RETURNING ${VERSION_COLUMNS}`
      return toVersion(row)
    })
  }

  async adoptedLevelOf(htxProfileId: string, fromKey: string): Promise<DocumentLevel | null> {
    const rows = await prisma.$queryRaw<{ classification: DocumentLevel }[]>`
      SELECT d.classification::text AS classification
        FROM core.document_versions v JOIN core.documents d ON d.id = v.document_id AND d.htx_profile_id = v.htx_profile_id
       WHERE v.htx_profile_id = ${htxProfileId} AND v.adopted_from_key = ${fromKey}`
    return rows[0]?.classification ?? null
  }

  async adoptDocument(input: Parameters<DocumentLifecyclePort['adoptDocument']>[0]): Promise<{ document: DocumentRecord; version: VersionRecord } | null> {
    try {
      return await asActor(input.actorId, async (tx) => {
        const [document] = await tx.$queryRaw<DocumentRow[]>`
          INSERT INTO core.documents AS d (id, htx_profile_id, zone, title, classification, state, owner_user_id, created_by_id, updated_at)
          VALUES (${input.documentId}, ${input.htxProfileId}, ${input.zone}::core.document_zone, ${input.title}, ${input.classification}::core.document_classification,
                  ${input.zone === 'ARCHIVES' ? 'ARCHIVED' : 'ACTIVE'}::core.document_state, ${input.ownerUserId}, ${input.actorId}, CURRENT_TIMESTAMP)
          RETURNING ${DOCUMENT_COLUMNS}`
        const [version] = await tx.$queryRaw<VersionRow[]>`
          INSERT INTO core.document_versions AS v (id, document_id, htx_profile_id, version_no, storage_key, adopted_from_key, file_name, content_type,
                                                   size_bytes, sha256, etag, completed_at, created_by_id)
          VALUES (${randomUUID()}, ${input.documentId}, ${input.htxProfileId}, 1, ${input.storageKey}, ${input.fromKey}, ${input.fileName}, ${input.contentType},
                  ${input.sizeBytes}, ${input.sha256}, ${input.etag}, CURRENT_TIMESTAMP, ${input.actorId})
          RETURNING ${VERSION_COLUMNS}`
        return { document: toDocument(document), version: toVersion(version) }
      })
    } catch (error) {
      if (isUniqueViolation(error)) return null
      throw error
    }
  }

  async findVersion(htxProfileId: string, documentId: string, versionId: string): Promise<VersionRecord | null> {
    const rows = await prisma.$queryRaw<VersionRow[]>`
      SELECT ${VERSION_COLUMNS} FROM core.document_versions v WHERE v.id = ${versionId} AND v.document_id = ${documentId} AND v.htx_profile_id = ${htxProfileId}`
    return rows[0] ? toVersion(rows[0]) : null
  }

  async listVersions(htxProfileId: string, documentId: string): Promise<VersionRecord[]> {
    const rows = await prisma.$queryRaw<VersionRow[]>`
      SELECT ${VERSION_COLUMNS} FROM core.document_versions v WHERE v.document_id = ${documentId} AND v.htx_profile_id = ${htxProfileId} ORDER BY v.version_no`
    return rows.map(toVersion)
  }

  async completeVersion(input: Parameters<DocumentLifecyclePort['completeVersion']>[0]): Promise<boolean> {
    return asActor(input.actorId, async (tx) => {
      const done = await tx.$executeRaw`
        UPDATE core.document_versions SET sha256 = ${input.sha256}, size_bytes = ${input.sizeBytes}, etag = ${input.etag}, completed_at = CURRENT_TIMESTAMP
         WHERE id = ${input.versionId} AND htx_profile_id = ${input.htxProfileId} AND review_state = 'DRAFT'::core.document_review_state AND sha256 IS NULL`
      return done === 1
    })
  }

  async submitVersion(htxProfileId: string, versionId: string, actorId: string): Promise<boolean> {
    return asActor(actorId, async (tx) => {
      const done = await tx.$executeRaw`
        UPDATE core.document_versions SET review_state = 'SUBMITTED'::core.document_review_state, submitted_at = CURRENT_TIMESTAMP
         WHERE id = ${versionId} AND htx_profile_id = ${htxProfileId} AND review_state = 'DRAFT'::core.document_review_state AND sha256 IS NOT NULL`
      return done === 1
    })
  }

  async reviewVersion(input: Parameters<DocumentLifecyclePort['reviewVersion']>[0]): Promise<boolean> {
    return asActor(input.reviewerId, async (tx) => {
      // created_by_id <> reviewer is also a CHECK of the table; the condition here turns a refusal into "no row" instead of an error.
      const done = await tx.$executeRaw`
        UPDATE core.document_versions SET review_state = ${input.decision}::core.document_review_state, reviewed_by_id = ${input.reviewerId},
               reviewed_at = CURRENT_TIMESTAMP, review_note = ${input.note}
         WHERE id = ${input.versionId} AND htx_profile_id = ${input.htxProfileId} AND review_state = 'SUBMITTED'::core.document_review_state AND created_by_id <> ${input.reviewerId}`
      return done === 1
    })
  }

  async findPublicationByKey(htxProfileId: string, documentId: string, idempotencyKey: string) {
    const rows = await prisma.$queryRaw<PublicationDbRow[]>`
      SELECT p.id, p.action::text AS action, p.version_id, p.previous_version_id, p.actor_id, p.at, p.note, p.request_hash, v.version_no
        FROM core.document_publications p LEFT JOIN core.document_versions v ON v.id = p.version_id
       WHERE p.document_id = ${documentId} AND p.htx_profile_id = ${htxProfileId} AND p.idempotency_key = ${idempotencyKey}`
    return rows[0] ? toPublication(rows[0]) : null
  }

  async applyPublication(input: PublicationInput): Promise<PublicationOutcome> {
    return asActor(input.actorId, async (tx) => {
      // The cooperative row first (the order approval uses), shared: a phase approval measuring the difference waits for this change, and this waits for it.
      await tx.$executeRaw`SELECT 1 FROM core.htx_profiles WHERE id = ${input.htxProfileId} FOR SHARE`
      const [document] = await tx.$queryRaw<{ current_version_id: string | null; state: string; classification: string }[]>`
        SELECT current_version_id, state::text AS state, classification::text AS classification FROM core.documents WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId} FOR UPDATE`
      if (!document) throw new NotFoundError('Document not found')
      const [existing] = await tx.$queryRaw<PublicationDbRow[]>`
        SELECT p.id, p.action::text AS action, p.version_id, p.previous_version_id, p.actor_id, p.at, p.note, p.request_hash, v.version_no
          FROM core.document_publications p LEFT JOIN core.document_versions v ON v.id = p.version_id
         WHERE p.document_id = ${input.documentId} AND p.idempotency_key = ${input.idempotencyKey}`
      const decision = decidePublication({
        existing: existing ? { requestHash: existing.request_hash.trim() } : null, requestHash: input.requestHash,
        expectedCurrentVersionId: input.expectedCurrentVersionId, actualCurrentVersionId: document.current_version_id,
      })
      if (decision === 'key_reused') return { decision }
      if (decision === 'stale') return { decision, currentVersionId: document.current_version_id }
      if (decision === 'replay' && existing) {
        return { decision, documentId: input.documentId, action: existing.action, versionId: existing.version_id, versionNo: existing.version_no, at: existing.at }
      }
      if (document.state === 'ARCHIVED') throw new ConflictError('DOCUMENT_ARCHIVED', 'An archived document is read-only.')
      // Read under the row lock, so a raise to SECRET that raced this publish is seen here.
      if (input.action === 'PUBLISH' && !isPublishableLevel(document.classification as DocumentLevel)) throw new ForbiddenError('A SECRET document is never published.', 'SECRET_NOT_PUBLISHABLE')

      let versionNo: number | null = null
      if (input.action === 'PUBLISH') {
        const [version] = await tx.$queryRaw<{ version_no: number; review_state: string }[]>`
          SELECT version_no, review_state::text AS review_state FROM core.document_versions
           WHERE id = ${input.versionId} AND document_id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId}`
        if (!version) throw new NotFoundError('Version not found')
        if (version.review_state !== 'APPROVED') throw new ConflictError('VERSION_NOT_APPROVED', 'Only an approved version is published.')
        versionNo = version.version_no
        await tx.$executeRaw`
          UPDATE core.documents SET current_version_id = ${input.versionId}, state = 'ACTIVE'::core.document_state, updated_at = CURRENT_TIMESTAMP
           WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId}`
      } else {
        if (!document.current_version_id) throw new ConflictError('NOTHING_TO_WITHDRAW', 'The document has no published version.')
        await tx.$executeRaw`
          UPDATE core.documents SET current_version_id = NULL, state = 'WITHDRAWN'::core.document_state, updated_at = CURRENT_TIMESTAMP
           WHERE id = ${input.documentId} AND htx_profile_id = ${input.htxProfileId}`
      }
      const [row] = await tx.$queryRaw<{ at: Date }[]>`
        INSERT INTO core.document_publications (id, document_id, htx_profile_id, version_id, previous_version_id, action, actor_id, note, idempotency_key, request_hash)
        VALUES (${randomUUID()}, ${input.documentId}, ${input.htxProfileId}, ${input.versionId}, ${document.current_version_id}, ${input.action}::core.document_publication_action,
                ${input.actorId}, ${input.note}, ${input.idempotencyKey}, ${input.requestHash})
        RETURNING at`
      return { decision: 'apply', documentId: input.documentId, action: input.action, versionId: input.versionId, versionNo, at: row.at }
    })
  }

  async history(htxProfileId: string, documentId: string): Promise<PublicationRow[]> {
    const rows = await prisma.$queryRaw<PublicationDbRow[]>`
      SELECT p.id, p.action::text AS action, p.version_id, p.previous_version_id, p.actor_id, p.at, p.note, p.request_hash, v.version_no
        FROM core.document_publications p LEFT JOIN core.document_versions v ON v.id = p.version_id
       WHERE p.document_id = ${documentId} AND p.htx_profile_id = ${htxProfileId} ORDER BY p.at, p.id`
    return rows.map(toPublication)
  }

  async findPublishedPublicVersion(htxCode: string, key: string) {
    const rows = await prisma.$queryRaw<{ document_id: string; version_no: number; etag: string | null }[]>`
      SELECT d.id AS document_id, v.version_no, v.etag FROM core.documents d
        JOIN core.document_versions v ON v.id = d.current_version_id AND v.document_id = d.id
        JOIN core.htx_profiles h ON h.id = d.htx_profile_id
       WHERE h.htx_code = ${htxCode} AND v.storage_key = ${key} AND d.classification::text = ANY(${levelsSignableBy('public')}::text[])
         AND d.state = 'ACTIVE'::core.document_state AND v.review_state = 'APPROVED'::core.document_review_state LIMIT 1`
    return rows[0] ? { documentId: rows[0].document_id, versionNo: rows[0].version_no, etag: rows[0].etag } : null
  }
}

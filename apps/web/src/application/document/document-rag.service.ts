// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { effectiveDocumentLevel } from '@/domain/document/effective-level'
import { isDocumentStaff } from '@/domain/document/document-lifecycle'
import type { DocumentLevel } from '@/domain/document/document-classification'
import type { DocumentLifecyclePort, CatalogRow } from '@/domain/document/ports/document-lifecycle.port'
import { isScanClean, type DocumentObjectStore } from '@/domain/document/ports/document-object-store.port'
import type { DocumentRagPhasePort, RagMeasureReads } from '@/domain/document/ports/document-rag-phase.port'
import { enteringProblem, inRagScope, isAdjacentPhase, ragDifference, type RagAudience, type RagDifference, type RagPhase } from '@/domain/document/rag-scope'
import { ConflictError, ForbiddenError, NotFoundError } from '@/domain/errors'
import { logger } from '@/lib/logger'
import type { LifecycleActor } from './document-lifecycle.service'

/** One managed document the assistant may read: the effective version, by key. */
export interface RagManagedDocument {
  documentId: string
  title: string
  versionNo: number
  key: string
  fileName: string
  contentType: string
}

export interface RagSource {
  phase: RagPhase
  /** What the gate admits for this reader, whatever the phase (phase A only counts it). */
  managed: RagManagedDocument[]
  /** Flat keys that a managed document holds a copy of, with that document's classification (the flat file's level is the stricter of the two). */
  adoptedLevels: ReadonlyMap<string, DocumentLevel>
  /** INTERNAL flat files are for the cooperative's own model and manager or officer only. */
  internalAllowed: boolean
}

/** Scan lookups of one measurement run this many at a time (the approval holds the cooperative's row lock). */
const SCAN_BATCH = 8
const rowLevel = (row: CatalogRow) => effectiveDocumentLevel({ managed: true, classification: row.classification })
const isPublished = (row: CatalogRow) => row.state === 'ACTIVE' && row.current !== null

/**
 * The phase of the assistant's reach (A, B, C) and what the gate admits from the catalogue. Changing the phase takes two different
 * managers: one asks, another approves, and the record (who, when, difference) is append-only. One step at a time, back as well as forward.
 */
export class DocumentRagService {
  constructor(private readonly phases: DocumentRagPhasePort, private readonly lifecycle: DocumentLifecyclePort, private readonly store: DocumentObjectStore) {}

  private assertManager(actor: LifecycleActor): void {
    if (actor.role !== 'manager') throw new ForbiddenError('Chỉ quản lý HTX được đổi phạm vi đọc của trợ lý.')
  }

  /**
   * What a phase change does, for a manager and the cooperative's own model, measured through `reads` (the approving transaction at approval).
   * On a step that adds reading scope the level of every document that would enter, read again through `reads`, must still be PUBLIC or
   * INTERNAL: that includes those the request named, so a document raised after the request blocks the approval. A step that only removes
   * scope is never refused. The flat files that phase A reads (and B and C do not) are counted from the same read; the step A to B shows them as leaving.
   */
  private async differenceFor(from: RagPhase, to: RagPhase, reads: RagMeasureReads, requested: RagDifference | null): Promise<RagDifference> {
    const rows = await reads.catalog()
    // A version the scanner no longer finds clean is not read, so it does not enter. shortcut: one scan lookup per admitted document, in batches of 8, while the lock is held; add a cache or a bulk verdict read when a cooperative has thousands of published documents.
    const admitted = rows.filter((row) => row.current && inRagScope({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed }, { role: 'manager', audience: 'local_model' }))
    // A lookup that fails is not "not clean": it throws, the approving transaction rolls back and the request stays pending (a 500 from the route), so a storage outage cannot record a difference that leaves documents out.
    const clean: boolean[] = []
    for (let start = 0; start < admitted.length; start += SCAN_BATCH) {
      clean.push(...await Promise.all(admitted.slice(start, start + SCAN_BATCH).map((row) => isScanClean(this.store, row.current!.storageKey))))
    }
    const inScope = admitted.filter((_, index) => clean[index]).map((row) => ({ id: row.id, level: rowLevel(row) }))
    const difference = ragDifference(from, to, inScope, await reads.countLabelledFlatFiles())
    const levels = new Map(rows.map((row) => [row.id, rowLevel(row)]))
    const ids = Array.from(new Set([...difference.entering, ...(requested?.entering ?? [])].map((entry) => entry.id)))
    const problem = enteringProblem(from, to, ids, levels)
    if (problem) throw new ConflictError('UNLABELLED_WOULD_ENTER', 'Một tài liệu sắp vào phạm vi đọc không còn là PUBLIC hoặc INTERNAL; hãy xem lại rồi yêu cầu lại.', { document_id: problem })
    return difference
  }

  async status(actor: LifecycleActor) {
    this.assertManager(actor)
    const [phase, pending, history] = await Promise.all([this.phases.currentPhase(actor.htxProfileId), this.phases.pendingRequest(actor.htxProfileId), this.phases.history(actor.htxProfileId)])
    return {
      phase,
      pending: pending && { id: pending.id, to_phase: pending.toPhase, requested_by_id: pending.requestedById, requested_at: pending.requestedAt.toISOString(), difference: pending.difference },
      history: history.map((change) => ({
        seq: change.seq, from_phase: change.fromPhase, to_phase: change.toPhase, requested_by_id: change.requestedById, approved_by_id: change.approvedById,
        approved_at: change.approvedAt.toISOString(), difference: change.difference,
      })),
    }
  }

  async requestChange(actor: LifecycleActor, toPhase: RagPhase) {
    this.assertManager(actor)
    const from = await this.phases.currentPhase(actor.htxProfileId)
    if (!isAdjacentPhase(from, toPhase)) throw new ConflictError('PHASE_STEP_NOT_ALLOWED', 'Phạm vi đọc đổi từng bước: A sang B, B sang A hoặc C, C sang B.', { current_phase: from })
    const difference = await this.differenceFor(from, toPhase, {
      catalog: () => this.lifecycle.listCatalog(actor.htxProfileId),
      countLabelledFlatFiles: () => this.phases.countLabelledFlatFiles(actor.htxCode),
    }, null)
    const created = await this.phases.createRequest({ htxProfileId: actor.htxProfileId, toPhase, requestedById: actor.userId, difference })
    return { id: created.id, from_phase: from, to_phase: created.toPhase, difference: created.difference }
  }

  /** The difference is measured again by the repository under the lock of the cooperative, so the record is what was true at approval. */
  async approve(actor: LifecycleActor, requestId: string) {
    this.assertManager(actor)
    const request = await this.phases.findRequest(actor.htxProfileId, requestId)
    if (!request) throw new NotFoundError('Không tìm thấy yêu cầu')
    if (request.requestedById === actor.userId) throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    const result = await this.phases.approveRequest({ htxProfileId: actor.htxProfileId, requestId, approverId: actor.userId, measure: (from, to, reads) => this.differenceFor(from, to, reads, request.difference) })
    if (result.outcome === 'not_found') throw new NotFoundError('Không tìm thấy yêu cầu')
    if (result.outcome === 'self_approval') throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    if (result.outcome === 'not_pending') throw new ConflictError('REQUEST_NOT_PENDING', 'Yêu cầu này không còn chờ duyệt.')
    if (result.outcome === 'not_adjacent') throw new ConflictError('PHASE_STEP_NOT_ALLOWED', 'Phạm vi đọc đã đổi, hãy yêu cầu lại.')
    return { id: requestId, from_phase: result.from, to_phase: request.toPhase, difference: result.difference }
  }

  /**
   * What the assistant may read for this reader: the phase, and the catalogue documents the single gate admits. A version whose object
   * is no longer the one that was hashed (its etag differs), or that the scanner no longer finds clean, is skipped and logged by id and number only.
   * shortcut: one stat per admitted document on every question; add a cache when a cooperative has hundreds of published documents.
   */
  async source(reader: { htxProfileId: string; htxCode: string; role: string }, audience: RagAudience): Promise<RagSource> {
    const [phase, rows, adoptedLevels] = await Promise.all([this.phases.currentPhase(reader.htxProfileId), this.lifecycle.listCatalog(reader.htxProfileId), this.phases.adoptedFlatLevels(reader.htxCode)])
    const admitted = rows.filter((row) => row.current && inRagScope({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed }, { role: reader.role, audience }))
    const verified = await Promise.all(admitted.map(async (row) => {
      const object = await this.store.stat(row.current!.storageKey).catch(() => null)
      if (!object || !row.current!.etag || object.etag !== row.current!.etag) {
        logger.warn('RAG skipped a version whose bytes changed', { document_id: row.id, version_no: row.current!.versionNo })
        return null
      }
      // The verdict as it is now: a version quarantined after publication is not read.
      if (!(await isScanClean(this.store, row.current!.storageKey).catch(() => false))) {
        logger.warn('RAG skipped a version that is not scanned clean', { document_id: row.id, version_no: row.current!.versionNo })
        return null
      }
      return row
    }))
    const managed = verified.filter((row): row is CatalogRow => row !== null)
      .map((row) => ({ documentId: row.id, title: row.title, versionNo: row.current!.versionNo, key: row.current!.storageKey, fileName: row.current!.fileName, contentType: row.current!.contentType }))
    return { phase, managed, adoptedLevels, internalAllowed: audience === 'local_model' && isDocumentStaff(reader.role) }
  }
}

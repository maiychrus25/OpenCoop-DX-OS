// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { effectiveDocumentLevel } from '@/domain/document/effective-level'
import { isDocumentStaff } from '@/domain/document/document-lifecycle'
import type { DocumentLevel } from '@/domain/document/document-classification'
import type { DocumentLifecyclePort, CatalogRow } from '@/domain/document/ports/document-lifecycle.port'
import type { DocumentObjectStore } from '@/domain/document/ports/document-object-store.port'
import type { DocumentRagPhasePort } from '@/domain/document/ports/document-rag-phase.port'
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
   * What a phase change does now, for a manager and the cooperative's own model. `candidates` are all published, AI-allowed documents of
   * Areas and Resources before the level filter: `enteringProblem` looks at those, so it does not depend on the filter it checks.
   */
  private async differenceFor(actor: LifecycleActor, from: RagPhase, to: RagPhase): Promise<RagDifference> {
    const rows = await this.lifecycle.listCatalog(actor.htxProfileId)
    const asCandidate = (row: CatalogRow) => ({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed })
    const candidates = rows.filter((row) => (row.zone === 'AREAS' || row.zone === 'RESOURCES') && isPublished(row) && row.aiAllowed).map((row) => ({ id: row.id, level: rowLevel(row) }))
    const problem = enteringProblem(candidates)
    if (problem) throw new ConflictError('UNLABELLED_WOULD_ENTER', 'Có tài liệu Tối mật đang công bố và cho AI đọc; hãy tắt quyền AI hoặc rút lại trước khi đổi phạm vi đọc.', { document_id: problem })
    const inScope = rows
      .filter((row) => inRagScope(asCandidate(row), { role: 'manager', audience: 'local_model' }))
      .map((row) => ({ id: row.id, level: rowLevel(row) }))
    return ragDifference(from, to, inScope, await this.phases.countLabelledFlatFiles(actor.htxCode))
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
    const difference = await this.differenceFor(actor, from, toPhase)
    const created = await this.phases.createRequest({ htxProfileId: actor.htxProfileId, toPhase, requestedById: actor.userId, difference })
    return { id: created.id, from_phase: from, to_phase: created.toPhase, difference: created.difference }
  }

  /** The difference is measured again by the repository under the lock of the cooperative, so the record is what was true at approval. */
  async approve(actor: LifecycleActor, requestId: string) {
    this.assertManager(actor)
    const request = await this.phases.findRequest(actor.htxProfileId, requestId)
    if (!request) throw new NotFoundError('Không tìm thấy yêu cầu')
    if (request.requestedById === actor.userId) throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    const result = await this.phases.approveRequest({ htxProfileId: actor.htxProfileId, requestId, approverId: actor.userId, measure: (from, to) => this.differenceFor(actor, from, to) })
    if (result.outcome === 'not_found') throw new NotFoundError('Không tìm thấy yêu cầu')
    if (result.outcome === 'self_approval') throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    if (result.outcome === 'not_pending') throw new ConflictError('REQUEST_NOT_PENDING', 'Yêu cầu này không còn chờ duyệt.')
    if (result.outcome === 'not_adjacent') throw new ConflictError('PHASE_STEP_NOT_ALLOWED', 'Phạm vi đọc đã đổi, hãy yêu cầu lại.')
    return { id: requestId, from_phase: result.from, to_phase: request.toPhase, difference: result.difference }
  }

  /**
   * What the assistant may read for this reader: the phase, and the catalogue documents the single gate admits. A version whose object
   * is no longer the one that was hashed (its etag differs) is skipped and logged by id and number only.
   * shortcut: one stat per admitted document on every question; add a cache when a cooperative has hundreds of published documents.
   */
  async source(reader: { htxProfileId: string; htxCode: string; role: string }, audience: RagAudience): Promise<RagSource> {
    const [phase, rows, adoptedLevels] = await Promise.all([this.phases.currentPhase(reader.htxProfileId), this.lifecycle.listCatalog(reader.htxProfileId), this.phases.adoptedFlatLevels(reader.htxCode)])
    const admitted = rows.filter((row) => row.current && inRagScope({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed }, { role: reader.role, audience }))
    const verified = await Promise.all(admitted.map(async (row) => {
      const object = await this.store.stat(row.current!.storageKey).catch(() => null)
      if (object && row.current!.etag && object.etag === row.current!.etag) return row
      logger.warn('RAG skipped a version whose bytes changed', { document_id: row.id, version_no: row.current!.versionNo })
      return null
    }))
    const managed = verified.filter((row): row is CatalogRow => row !== null)
      .map((row) => ({ documentId: row.id, title: row.title, versionNo: row.current!.versionNo, key: row.current!.storageKey, fileName: row.current!.fileName, contentType: row.current!.contentType }))
    return { phase, managed, adoptedLevels, internalAllowed: audience === 'local_model' && isDocumentStaff(reader.role) }
  }
}

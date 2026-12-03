// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { effectiveDocumentLevel } from '@/domain/document/effective-level'
import { isDocumentStaff } from '@/domain/document/document-lifecycle'
import type { DocumentLifecyclePort, CatalogRow } from '@/domain/document/ports/document-lifecycle.port'
import type { DocumentRagPhasePort } from '@/domain/document/ports/document-rag-phase.port'
import { enteringProblem, inRagScope, isAdjacentPhase, ragDifference, type RagAudience, type RagDifference, type RagPhase } from '@/domain/document/rag-scope'
import { ConflictError, ForbiddenError, NotFoundError } from '@/domain/errors'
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
  /** Flat keys that a managed document holds a copy of. */
  adoptedKeys: ReadonlySet<string>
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
  constructor(private readonly phases: DocumentRagPhasePort, private readonly lifecycle: DocumentLifecyclePort) {}

  private assertManager(actor: LifecycleActor): void {
    if (actor.role !== 'manager') throw new ForbiddenError('Chỉ quản lý HTX được đổi phạm vi đọc của trợ lý.')
  }

  /** Managed documents in scope for the cooperative's own model and a manager: the measure of a phase change. */
  private async differenceFor(actor: LifecycleActor, from: RagPhase, to: RagPhase): Promise<RagDifference> {
    const rows = await this.lifecycle.listCatalog(actor.htxProfileId)
    const inScope = rows
      .filter((row) => inRagScope({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed }, { role: 'manager', audience: 'local_model' }))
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
    const problem = enteringProblem(difference)
    if (problem) throw new ConflictError('UNLABELLED_WOULD_ENTER', 'Một tài liệu chưa đủ nhãn sẽ vào phạm vi đọc.', { document_id: problem })
    const created = await this.phases.createRequest({ htxProfileId: actor.htxProfileId, toPhase, requestedById: actor.userId, difference })
    return { id: created.id, from_phase: from, to_phase: created.toPhase, difference: created.difference }
  }

  /** The difference is measured again here, so what is approved is what the phase change does now, not what it did when asked. */
  async approve(actor: LifecycleActor, requestId: string) {
    this.assertManager(actor)
    const request = await this.phases.findRequest(actor.htxProfileId, requestId)
    if (!request) throw new NotFoundError('Không tìm thấy yêu cầu')
    if (request.requestedById === actor.userId) throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    const from = await this.phases.currentPhase(actor.htxProfileId)
    const difference = await this.differenceFor(actor, from, request.toPhase)
    const problem = enteringProblem(difference)
    if (problem) throw new ConflictError('UNLABELLED_WOULD_ENTER', 'Một tài liệu chưa đủ nhãn sẽ vào phạm vi đọc.', { document_id: problem })
    const outcome = await this.phases.approveRequest({ htxProfileId: actor.htxProfileId, requestId, approverId: actor.userId, difference })
    if (outcome === 'not_found') throw new NotFoundError('Không tìm thấy yêu cầu')
    if (outcome === 'self_approval') throw new ForbiddenError('Người yêu cầu không được tự duyệt.', 'SELF_APPROVAL_FORBIDDEN')
    if (outcome === 'not_pending') throw new ConflictError('REQUEST_NOT_PENDING', 'Yêu cầu này không còn chờ duyệt.')
    if (outcome === 'not_adjacent') throw new ConflictError('PHASE_STEP_NOT_ALLOWED', 'Phạm vi đọc đã đổi, hãy yêu cầu lại.')
    return { id: requestId, from_phase: from, to_phase: request.toPhase, difference }
  }

  /** What the assistant may read for this reader: the phase, and the catalogue documents the single gate admits. */
  async source(reader: { htxProfileId: string; htxCode: string; role: string }, audience: RagAudience): Promise<RagSource> {
    const [phase, rows, adoptedKeys] = await Promise.all([this.phases.currentPhase(reader.htxProfileId), this.lifecycle.listCatalog(reader.htxProfileId), this.phases.adoptedFlatKeys(reader.htxCode)])
    const managed = rows
      .filter((row) => row.current && inRagScope({ zone: row.zone, level: rowLevel(row), published: isPublished(row), aiAllowed: row.aiAllowed }, { role: reader.role, audience }))
      .map((row) => ({ documentId: row.id, title: row.title, versionNo: row.current!.versionNo, key: row.current!.storageKey, fileName: row.current!.fileName, contentType: row.current!.contentType }))
    return { phase, managed, adoptedKeys, internalAllowed: audience === 'local_model' && isDocumentStaff(reader.role) }
  }
}

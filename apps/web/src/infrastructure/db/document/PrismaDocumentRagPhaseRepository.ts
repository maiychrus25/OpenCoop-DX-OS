// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { randomUUID } from 'node:crypto'
import { zoneOfKey } from '@/domain/document/document-lifecycle'
import type { ApprovePhaseResult, DocumentRagPhasePort, RagMeasureReads, RagPhaseChange, RagPhaseRequest } from '@/domain/document/ports/document-rag-phase.port'
import type { DocumentLevel } from '@/domain/document/document-classification'
import { effectiveFlatLevel } from '@/domain/document/effective-level'
import { isAdjacentPhase, levelAdmitted, ragAdmittedLevels, type RagDifference, type RagPhase } from '@/domain/document/rag-scope'
import { prisma } from '@/infrastructure/db/prisma.client'
import { catalogRows, loadAllAdoptedLevels } from './PrismaDocumentLifecycleRepository'

interface RequestRow { id: string; to_phase: RagPhase; status: RagPhaseRequest['status']; requested_by_id: string; requested_at: Date; difference: RagDifference }
interface ChangeRow { id: string; seq: number; from_phase: RagPhase; to_phase: RagPhase; requested_by_id: string; approved_by_id: string; approved_at: Date; difference: RagDifference }

const toRequest = (r: RequestRow): RagPhaseRequest => ({ id: r.id, toPhase: r.to_phase, status: r.status, requestedById: r.requested_by_id, requestedAt: r.requested_at, difference: r.difference })
const toChange = (r: ChangeRow): RagPhaseChange => ({ id: r.id, seq: r.seq, fromPhase: r.from_phase, toPhase: r.to_phase, requestedById: r.requested_by_id, approvedById: r.approved_by_id, approvedAt: r.approved_at, difference: r.difference })

const REQUEST_COLUMNS = `id, to_phase::text AS to_phase, status::text AS status, requested_by_id, requested_at, difference`

export class PrismaDocumentRagPhaseRepository implements DocumentRagPhasePort {
  async currentPhase(htxProfileId: string): Promise<RagPhase> {
    const [row] = await prisma.$queryRaw<{ to_phase: RagPhase }[]>`
      SELECT to_phase::text AS to_phase FROM core.document_rag_phase_changes WHERE htx_profile_id = ${htxProfileId} ORDER BY seq DESC LIMIT 1`
    return row?.to_phase ?? 'A'
  }

  async pendingRequest(htxProfileId: string): Promise<RagPhaseRequest | null> {
    const [row] = await prisma.$queryRawUnsafe<RequestRow[]>(`SELECT ${REQUEST_COLUMNS} FROM core.document_rag_phase_requests WHERE htx_profile_id = $1 AND status = 'PENDING'`, htxProfileId)
    return row ? toRequest(row) : null
  }

  async findRequest(htxProfileId: string, requestId: string): Promise<RagPhaseRequest | null> {
    const [row] = await prisma.$queryRawUnsafe<RequestRow[]>(`SELECT ${REQUEST_COLUMNS} FROM core.document_rag_phase_requests WHERE htx_profile_id = $1 AND id = $2`, htxProfileId, requestId)
    return row ? toRequest(row) : null
  }

  async history(htxProfileId: string): Promise<RagPhaseChange[]> {
    const rows = await prisma.$queryRaw<ChangeRow[]>`
      SELECT id, seq, from_phase::text AS from_phase, to_phase::text AS to_phase, requested_by_id, approved_by_id, approved_at, difference
        FROM core.document_rag_phase_changes WHERE htx_profile_id = ${htxProfileId} ORDER BY seq`
    return rows.map(toChange)
  }

  async createRequest(input: { htxProfileId: string; toPhase: RagPhase; requestedById: string; difference: RagDifference }): Promise<RagPhaseRequest> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${input.requestedById}`}, true)`
      await tx.$executeRaw`SELECT 1 FROM core.htx_profiles WHERE id = ${input.htxProfileId} FOR NO KEY UPDATE`
      await tx.$executeRaw`
        UPDATE core.document_rag_phase_requests SET status = 'SUPERSEDED'::core.document_rag_request_status
         WHERE htx_profile_id = ${input.htxProfileId} AND status = 'PENDING'`
      const [row] = await tx.$queryRawUnsafe<RequestRow[]>(
        `INSERT INTO core.document_rag_phase_requests (id, htx_profile_id, to_phase, requested_by_id, difference)
         VALUES ($1, $2, $3::core.document_rag_phase, $4, $5::jsonb) RETURNING ${REQUEST_COLUMNS}`,
        randomUUID(), input.htxProfileId, input.toPhase, input.requestedById, JSON.stringify(input.difference))
      return toRequest(row)
    })
  }

  async approveRequest(input: { htxProfileId: string; requestId: string; approverId: string; measure: (from: RagPhase, to: RagPhase, reads: RagMeasureReads) => Promise<RagDifference> }): Promise<ApprovePhaseResult> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${input.approverId}`}, true)`
      // One approval at a time per cooperative: the phase read below cannot change before the change row is written. NO KEY UPDATE
      // does not block the inserts of documents, versions and spaces that reference the cooperative row.
      const [htx] = await tx.$queryRaw<{ htx_code: string }[]>`SELECT htx_code FROM core.htx_profiles WHERE id = ${input.htxProfileId} FOR NO KEY UPDATE`
      const refused = (outcome: ApprovePhaseResult['outcome']): ApprovePhaseResult => ({ outcome, from: null, difference: null })
      if (!htx) return refused('not_found')
      const htxCode = htx.htx_code
      const [request] = await tx.$queryRawUnsafe<RequestRow[]>(`SELECT ${REQUEST_COLUMNS} FROM core.document_rag_phase_requests WHERE htx_profile_id = $1 AND id = $2`, input.htxProfileId, input.requestId)
      if (!request) return refused('not_found')
      if (request.status !== 'PENDING') return refused('not_pending')
      if (request.requested_by_id === input.approverId) return refused('self_approval')
      const [current] = await tx.$queryRaw<{ to_phase: RagPhase }[]>`
        SELECT to_phase::text AS to_phase FROM core.document_rag_phase_changes WHERE htx_profile_id = ${input.htxProfileId} ORDER BY seq DESC LIMIT 1`
      const from = current?.to_phase ?? 'A'
      if (!isAdjacentPhase(from, request.to_phase)) return refused('not_adjacent')
      // Reads through this transaction, after the lock: what is measured is what this transaction sees.
      const difference = await input.measure(from, request.to_phase, {
        catalog: () => catalogRows(tx, input.htxProfileId),
        countLabelledFlatFiles: () => this.countLabelledFlatFiles(htxCode, tx),
      })
      await tx.$executeRaw`
        INSERT INTO core.document_rag_phase_changes (id, htx_profile_id, request_id, from_phase, to_phase, requested_by_id, requested_at, approved_by_id, difference)
        VALUES (${randomUUID()}, ${input.htxProfileId}, ${input.requestId}, ${from}::core.document_rag_phase, ${request.to_phase}::core.document_rag_phase,
                ${request.requested_by_id}, ${request.requested_at}, ${input.approverId}, ${JSON.stringify(difference)}::jsonb)`
      await tx.$executeRaw`UPDATE core.document_rag_phase_requests SET status = 'APPROVED'::core.document_rag_request_status WHERE id = ${input.requestId}`
      return { outcome: 'approved', from, difference }
    }, { timeout: 15000 })
  }

  async countLabelledFlatFiles(htxCode: string, db: Pick<typeof prisma, '$queryRaw'> = prisma): Promise<number> {
    const [labels, adopted] = await Promise.all([
      db.$queryRaw<{ object_key: string; classification: DocumentLevel }[]>`
        SELECT object_key, classification::text AS classification FROM core.document_labels WHERE htx_code = ${htxCode} AND classification::text = ANY(${ragAdmittedLevels('local_model', true)}::text[])`,
      loadAllAdoptedLevels(htxCode, db),
    ])
    return labels.filter((label) => {
      const zone = zoneOfKey(label.object_key, htxCode)
      if (zone !== 'AREAS' && zone !== 'RESOURCES') return false
      // The level phase A applies: the stricter of the label and the document that adopted the file.
      return levelAdmitted(effectiveFlatLevel(label.object_key, label.classification, adopted.get(label.object_key)), 'local_model', true)
    }).length
  }

  adoptedFlatLevels(htxCode: string) {
    return loadAllAdoptedLevels(htxCode)
  }
}

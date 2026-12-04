// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DocumentLevel } from '@/domain/document/document-classification'
import type { CatalogRow } from '@/domain/document/ports/document-lifecycle.port'
import type { RagDifference, RagPhase } from '@/domain/document/rag-scope'

/** What a difference is measured from. At approval these read through the approving transaction, so they see what that transaction sees. */
export interface RagMeasureReads {
  catalog(): Promise<CatalogRow[]>
  countLabelledFlatFiles(): Promise<number>
}

export interface RagPhaseRequest {
  id: string
  toPhase: RagPhase
  status: 'PENDING' | 'APPROVED' | 'SUPERSEDED'
  requestedById: string
  requestedAt: Date
  difference: RagDifference
}

export interface RagPhaseChange {
  id: string
  seq: number
  fromPhase: RagPhase
  toPhase: RagPhase
  requestedById: string
  approvedById: string
  approvedAt: Date
  difference: RagDifference
}

export type ApprovePhaseOutcome = 'approved' | 'not_found' | 'not_pending' | 'self_approval' | 'not_adjacent'

export interface ApprovePhaseResult {
  outcome: ApprovePhaseOutcome
  /** Set when approved: the phase the cooperative was in, and the difference measured under the lock. */
  from: RagPhase | null
  difference: RagDifference | null
}

/** The phase of a cooperative is the latest row of an append-only record; with none yet it is A. */
export interface DocumentRagPhasePort {
  currentPhase(htxProfileId: string): Promise<RagPhase>
  pendingRequest(htxProfileId: string): Promise<RagPhaseRequest | null>
  findRequest(htxProfileId: string, requestId: string): Promise<RagPhaseRequest | null>
  history(htxProfileId: string): Promise<RagPhaseChange[]>
  /** Makes an older pending request SUPERSEDED and stores this one, in one transaction. */
  createRequest(input: { htxProfileId: string; toPhase: RagPhase; requestedById: string; difference: RagDifference }): Promise<RagPhaseRequest>
  /**
   * Locks the cooperative, rechecks the request, the step and the two people, then calls `measure` (still under the lock, inside the
   * transaction, reading through it) and writes the change with what it returned, so the stored difference is the one that was true at approval. If `measure`
   * throws, nothing is written.
   */
  approveRequest(input: { htxProfileId: string; requestId: string; approverId: string; measure: (from: RagPhase, to: RagPhase, reads: RagMeasureReads) => Promise<RagDifference> }): Promise<ApprovePhaseResult>
  /** The flat files that phase A reads: an explicit PUBLIC or INTERNAL label in Areas or Resources, after the stricter level of an adopting document. An upper bound: an `.ai-ignore` folder is not looked at, labels of deleted or moved files remain, phase A reads only .pdf/.md/.txt to depth 4 and at most 30 files, and it counts for a manager with the cooperative's own model (an outside model read PUBLIC only). Phase B and C read none of them. */
  countLabelledFlatFiles(htxCode: string): Promise<number>
  /** Flat keys a managed document holds a copy of, with that document's classification: phase A takes the stricter level of the two for the flat file. */
  adoptedFlatLevels(htxCode: string): Promise<ReadonlyMap<string, DocumentLevel>>
}

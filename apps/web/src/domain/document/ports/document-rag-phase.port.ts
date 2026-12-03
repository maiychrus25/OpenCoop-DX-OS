// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { RagDifference, RagPhase } from '@/domain/document/rag-scope'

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

/** The phase of a cooperative is the latest row of an append-only record; with none yet it is A. */
export interface DocumentRagPhasePort {
  currentPhase(htxProfileId: string): Promise<RagPhase>
  pendingRequest(htxProfileId: string): Promise<RagPhaseRequest | null>
  findRequest(htxProfileId: string, requestId: string): Promise<RagPhaseRequest | null>
  history(htxProfileId: string): Promise<RagPhaseChange[]>
  /** Makes an older pending request SUPERSEDED and stores this one, in one transaction. */
  createRequest(input: { htxProfileId: string; toPhase: RagPhase; requestedById: string; difference: RagDifference }): Promise<RagPhaseRequest>
  /** Locks the cooperative, rechecks the request, the step and the two people, then writes the change and approves the request. */
  approveRequest(input: { htxProfileId: string; requestId: string; approverId: string; difference: RagDifference }): Promise<ApprovePhaseOutcome>
  /** Flat files with an explicit PUBLIC or INTERNAL label in Areas or Resources that no managed document has adopted. */
  countLabelledFlatFiles(htxCode: string): Promise<number>
  /** Flat keys a managed document holds a copy of: phase B reads the copy, not the flat file. */
  adoptedFlatKeys(htxCode: string): Promise<ReadonlySet<string>>
}

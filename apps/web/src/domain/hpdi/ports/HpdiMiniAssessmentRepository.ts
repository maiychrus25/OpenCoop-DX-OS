// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HpdiMiniAnswers, HpdiMiniResponse } from '@/domain/hpdi/hpdi-mini-assessment'

export interface AssessmentRow {
  id: string
  htxProfileId: string
  status: 'collecting' | 'published'
  /** Latest answer of each respondent, keyed by user id. */
  responses: Record<string, HpdiMiniResponse>
  rowVersion: number
  createdBy: string
  createdAt: Date
  updatedAt: Date
  publishedAt: Date | null
}

/** What `publish` stores; the repository adds id, supersedes_id and created_at. Tenths are exact (Mini answers are multiples of 10). */
export interface NewSnapshot {
  pTenths: number
  dTenths: number
  iTenths: number
  hTenths: number
  level: 1 | 2 | 3 | 4 | 5
  /** The final P/D/I the manager picked. */
  answers: HpdiMiniAnswers
  /** Frozen copy of every response (360), never averaged. */
  responses: Record<string, HpdiMiniResponse>
  respondentCount: number
  inputHash: string
  dataStatus: 'real' | 'synthetic'
  assessedAt: Date
  publishedBy: string
}

export interface SnapshotRow extends NewSnapshot {
  id: string
  htxProfileId: string
  assessmentId: string
  miniMethodId: 'hpdi-mini@1.0.0'
  formulaMethodId: 'hpdi-formula@1.0.0'
  roundingPolicy: string
  isOfficial: false
  supersedesId: string | null
  createdAt: Date
}

/** Every method takes the cooperative id and puts it in the WHERE; a foreign id answers like a missing one. */
export interface HpdiMiniAssessmentRepository {
  findCollecting(htxProfileId: string): Promise<AssessmentRow | null>
  /** A second collecting assessment for the cooperative fails with Prisma P2002 (the caller maps it to 409). */
  startCollecting(htxProfileId: string, createdBy: string): Promise<{ id: string; rowVersion: number }>
  putResponse(htxProfileId: string, id: string, response: HpdiMiniResponse): Promise<{ rowVersion: number } | 'not_found' | 'closed'>
  publish(htxProfileId: string, id: string, rowVersion: number, snapshot: NewSnapshot): Promise<SnapshotRow | 'not_found' | 'closed' | 'stale_row_version'>
  /** The snapshot no other snapshot supersedes. */
  latestSnapshot(htxProfileId: string): Promise<SnapshotRow | null>
  snapshotById(htxProfileId: string, id: string): Promise<SnapshotRow | null>
}

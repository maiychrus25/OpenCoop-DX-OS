// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { HpdiMiniAnswers, HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'

/** The contract the screens build on. No view carries a user id. */
export interface HpdiMiniResultView {
  snapshotId: string
  assessedAt: string
  methodId: 'hpdi-mini@1.0.0'
  formulaMethodId: 'hpdi-formula@1.0.0'
  labelVi: string
  warningVi: string
  isOfficialScore: false
  freshness: 'fresh' | 'stale'
  /** insufficient_evidence when stale. */
  dataStatus: DataProvenance
  /** null when stale: an old result hides its numbers. */
  scores: { H: number; P: number; D: number; I: number } | null
  level: 1 | 2 | 3 | 4 | 5 | null
  radar: { axisMax: { H: 100; P: 30; D: 30; I: 30 }; radii: { H: number; P: number; D: number; I: number } } | null
  source: { respondentRoles: HpdiMiniRole[]; respondentCount: number }
  coverage: { answeredRoles: number; expectedRoles: 3 }
}

export interface HpdiMiniDraftView {
  assessmentId: string
  rowVersion: number
  startedAt: string
  answeredRoles: HpdiMiniRole[]
  respondentCount: number
  myAnswers: HpdiMiniAnswers | null
  /** Manager only; never a user id. */
  responses?: { role: HpdiMiniRole; answers: HpdiMiniAnswers; answeredAt: string; mine: boolean }[]
  /** Manager only. */
  disagreement?: { P: number; D: number; I: number } | null
}

export interface HpdiMiniStateView {
  role: HpdiMiniRole
  canStart: boolean
  canSubmit: boolean
  canExport: boolean
  draft: HpdiMiniDraftView | null
  latest: HpdiMiniResultView | null
  full: { available: false; catalogMethodId: 'dti-axis-agri@0.1.0'; reasonVi: string }
}

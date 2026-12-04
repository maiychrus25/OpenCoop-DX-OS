// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'crypto'
import { computeHpdiMini } from '@/domain/hpdi/hpdi-mini'
import {
  HPDI_MINI_RESPONDENT_ROLES,
  canonicalHpdiMiniInput,
  hpdiMiniDisagreement,
  hpdiMiniRoleCoverage,
  type HpdiMiniAnswers,
  type HpdiMiniResponse,
  type HpdiMiniRole,
} from '@/domain/hpdi/hpdi-mini-assessment'
import type { HpdiMiniAssessmentRepository, SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'
import { ConflictError, NotFoundError } from '@/domain/errors'
import { measuredDataProvenance } from '@/lib/flags/hpdi-assessment'
import type { HpdiMiniDraftView, HpdiMiniResultView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'

export interface HpdiMiniCaller {
  htxProfileId: string
  userId: string
  role: HpdiMiniRole
}

const FULL_UNAVAILABLE_VI = 'Chế độ đầy đủ (DTI thực chứng) chưa mở: bộ chỉ tiêu trục còn là bản nháp và chưa được duyệt.'

/** Stores one cooperative's HPDI-Mini self-assessment and reads it back. Results are only ever computed by `computeHpdiMini`; roles are never averaged. */
export class HpdiMiniAssessmentUseCase {
  constructor(private readonly repo: HpdiMiniAssessmentRepository, private readonly now: () => Date = () => new Date()) {}

  async getState(who: HpdiMiniCaller): Promise<HpdiMiniStateView> {
    const [collecting, latest] = await Promise.all([this.repo.findCollecting(who.htxProfileId), this.repo.latestSnapshot(who.htxProfileId)])
    const manager = who.role === 'manager'
    let draft: HpdiMiniDraftView | null = null
    if (collecting) {
      const entries = Object.values(collecting.responses)
      draft = {
        assessmentId: collecting.id,
        rowVersion: collecting.rowVersion,
        startedAt: collecting.createdAt.toISOString(),
        answeredRoles: hpdiMiniRoleCoverage(entries).answeredRoles,
        respondentCount: entries.length,
        myAnswers: collecting.responses[who.userId]?.answers ?? null,
      }
      if (manager) {
        draft.responses = entries
          .map((r) => ({ role: r.role, answers: r.answers, answeredAt: r.answeredAt, mine: r.userId === who.userId }))
          .sort((a, b) => a.answeredAt.localeCompare(b.answeredAt) || a.role.localeCompare(b.role))
        draft.disagreement = hpdiMiniDisagreement(entries)
      }
    }
    return {
      role: who.role,
      canStart: manager && !collecting,
      canSubmit: manager && !!collecting,
      canExport: manager && !!latest,
      draft,
      latest: latest ? this.resultView(latest) : null,
      full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: FULL_UNAVAILABLE_VI },
    }
  }

  async start(who: HpdiMiniCaller): Promise<{ assessmentId: string; rowVersion: number }> {
    const { id, rowVersion } = await this.repo.startCollecting(who.htxProfileId, who.userId)
    return { assessmentId: id, rowVersion }
  }

  async putResponse(who: HpdiMiniCaller, assessmentId: string, answers: HpdiMiniAnswers): Promise<{ rowVersion: number }> {
    const response: HpdiMiniResponse = { userId: who.userId, role: who.role, answers, answeredAt: this.now().toISOString() }
    const result = await this.repo.putResponse(who.htxProfileId, assessmentId, response)
    return this.unwrap(result)
  }

  /** The manager's answers are the result; the stored responses are frozen by the repository next to them (no average). */
  async submit(who: HpdiMiniCaller, assessmentId: string, answers: HpdiMiniAnswers, rowVersion: number): Promise<HpdiMiniResultView> {
    // A result "declared by 0 people" must not exist: nothing is published while no response is stored.
    const collecting = await this.repo.findCollecting(who.htxProfileId)
    if (collecting?.id === assessmentId && Object.keys(collecting.responses).length === 0) {
      throw new ConflictError('ASSESSMENT_NO_RESPONSE', 'No one has answered yet; collect at least one answer before publishing.')
    }
    const now = this.now()
    const mini = computeHpdiMini({ ...answers, recordedAt: now, asOf: now })
    const result = await this.repo.publish(who.htxProfileId, assessmentId, rowVersion, {
      pTenths: Number(mini.tenths.P),
      dTenths: Number(mini.tenths.D),
      iTenths: Number(mini.tenths.I),
      hTenths: Number(mini.tenths.H),
      level: mini.level,
      answers,
      inputHash: createHash('sha256').update(canonicalHpdiMiniInput(answers)).digest('hex'),
      dataStatus: measuredDataProvenance(),
      assessedAt: now,
      publishedBy: who.userId,
    })
    return this.resultView(this.unwrap(result))
  }

  /** The snapshot of this cooperative, or NotFoundError (a foreign or missing id looks the same). */
  async snapshotForExport(who: HpdiMiniCaller, snapshotId: string): Promise<SnapshotRow> {
    const snapshot = await this.repo.snapshotById(who.htxProfileId, snapshotId)
    if (!snapshot) throw new NotFoundError()
    return snapshot
  }

  private unwrap<T>(result: T | 'not_found' | 'closed' | 'stale_row_version'): T {
    if (result === 'not_found') throw new NotFoundError()
    if (result === 'closed') throw new ConflictError('ASSESSMENT_CLOSED', 'This assessment is already published.')
    if (result === 'stale_row_version') throw new ConflictError('STALE_ROW_VERSION', 'The answers changed since you opened the page; reload and check them.')
    return result
  }

  /** Freshness is derived at read time and never stored; a stale result hides its numbers. */
  private resultView(s: SnapshotRow): HpdiMiniResultView {
    const mini = computeHpdiMini({ ...s.answers, recordedAt: s.assessedAt, asOf: this.now(), provenance: s.dataStatus })
    const stale = mini.freshness !== 'fresh'
    const responses = Object.values(s.responses)
    const roles = HPDI_MINI_RESPONDENT_ROLES.filter((role) => responses.some((r) => r.role === role))
    return {
      snapshotId: s.id,
      assessedAt: s.assessedAt.toISOString(),
      methodId: s.miniMethodId,
      formulaMethodId: s.formulaMethodId,
      labelVi: mini.assessmentLabelVi,
      warningVi: mini.warningVi,
      isOfficialScore: false,
      freshness: stale ? 'stale' : 'fresh',
      dataStatus: mini.dataStatus,
      scores: stale ? null : { H: mini.H, P: mini.P, D: mini.D, I: mini.I },
      level: stale ? null : mini.level,
      radar: stale ? null : { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: mini.radarRadii },
      source: { respondentRoles: [...roles], respondentCount: s.respondentCount },
      coverage: { answeredRoles: roles.length, expectedRoles: 3 },
    }
  }
}

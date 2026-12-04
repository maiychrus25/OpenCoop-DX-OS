// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { evaluateEvidenceFreshness, type EvidenceItemStatus } from '@/domain/hpdi/hpdi-mini'
import type { DataProvenance } from '@/domain/shared/data-provenance'

/** DX Journey (WP10-02): Assessment -> Pain -> Quick Win -> Review. Pure rules; the service applies them and the table only ever gains rows. */
export const JOURNEY_STAGES = ['assessment', 'pain', 'quick_win', 'review'] as const
export type JourneyStage = (typeof JOURNEY_STAGES)[number]
export const JOURNEY_DECISIONS = ['hold', 'integrate', 'stop'] as const
export type JourneyDecision = (typeof JOURNEY_DECISIONS)[number]
/** The state of the evidence behind the P (process) or D (data) axis; the same words as the HPDI-Mini evidence items, minus "not applicable". */
export type JourneyEvidenceState = Exclude<EvidenceItemStatus, 'not_applicable'>

type Base = { id: string; htxCode: string; cycleNo: number; seq: number; recordedAt: string; recordedBy: string; dataStatus: DataProvenance }
export type AssessmentRecord = Base & { stage: 'assessment'; assessmentSnapshotId: string; formulaVersion: string; miniVersion: string }
export type PainRecord = Base & {
  stage: 'pain'
  painVi: string
  metricNameVi: string
  metricUnit: string
  metricWindowDays: number
  metricSourceVi: string
  /** Null exactly when `dataStatus` is `insufficient_evidence`: an unmeasured baseline is never 0. */
  baselineValue: number | null
  stopCriteriaVi: string
  sponsorUserId: string
}
export type QuickWinRecord = Base & { stage: 'quick_win'; ownerUserId: string; backupUserId: string | null; goalKey: string; nextActionTaskId: string }
export type ReviewRecord = Base & { stage: 'review'; afterValue: number | null; decision: JourneyDecision; decisionNoteVi: string; decidedBy: string }
export type JourneyRecord = AssessmentRecord | PainRecord | QuickWinRecord | ReviewRecord

export type Refusal = { code: string; message: string }
const refuse = (code: string, message: string): Refusal => ({ code, message })

const AFTER: Record<JourneyStage, readonly (JourneyStage | null)[]> = {
  assessment: [null, 'review'],
  pain: ['assessment', 'pain'],
  quick_win: ['pain', 'quick_win'],
  review: ['quick_win'],
}
const NEEDS_VI: Record<JourneyStage, string> = {
  assessment: 'Chỉ bắt đầu một vòng mới khi chưa có vòng nào hoặc vòng trước đã có bước Xem xét.',
  pain: 'Cần có bước Tự đánh giá của vòng này trước khi ghi nỗi đau.',
  quick_win: 'Cần ghi nỗi đau và chỉ số của vòng này trước khi chọn việc thắng nhanh.',
  review: 'Chỉ xem xét được khi vòng này đã có việc thắng nhanh.',
}

/** `current` is the stage of the last record of the newest cycle (null when there is none). Null result = allowed. */
export function checkStageOrder(stage: JourneyStage, current: JourneyStage | null): Refusal | null {
  return AFTER[stage].includes(current) ? null : refuse('JOURNEY_STAGE_NOT_ALLOWED', NEEDS_VI[stage])
}

/** Where the new row goes. `records` are those of the newest cycle only; an assessment after a review opens the next cycle. */
export function positionFor(stage: JourneyStage, records: readonly Pick<JourneyRecord, 'cycleNo' | 'seq' | 'stage'>[]): { cycleNo: number; seq: number } {
  const last = records[records.length - 1]
  if (!last) return { cycleNo: 1, seq: 1 }
  return stage === 'assessment' ? { cycleNo: last.cycleNo + 1, seq: 1 } : { cycleNo: last.cycleNo, seq: last.seq + 1 }
}

/** Rule 1: the snapshot must exist and be at most `HPDI_EVIDENCE_STALE_DAYS` old, by the freshness rule of hpdi-mini (not a second rule). */
export function checkSnapshotFresh(assessedAt: Date | null, now: Date): Refusal | null {
  return evaluateEvidenceFreshness(assessedAt, now) === 'fresh'
    ? null
    : refuse('ASSESSMENT_REQUIRED', 'Chưa có bản tự đánh giá HPDI-Mini còn mới của HTX. Hãy làm bản tự đánh giá trước rồi quay lại bước này.')
}

/** A measure is null exactly when it says `insufficient_evidence`. */
export function checkMeasure(value: number | null, status: DataProvenance): Refusal | null {
  if ((value === null) === (status === 'insufficient_evidence')) return null
  return refuse(
    'MEASURE_INCONSISTENT',
    status === 'insufficient_evidence' ? 'Chưa đo thì không điền số: để trống giá trị.' : 'Đã đo thì cần điền giá trị; nếu chưa đo, chọn "chưa đủ bằng chứng".'
  )
}

export type QuickWinFacts = {
  ownerUserId: string
  backupUserId: string | null
  /** Active managers, officers and accountants of the cooperative. */
  activeUserIds: readonly string[]
  /** Goal keys of the adopted plan; null when the cooperative has none. */
  adoptedGoalKeys: readonly string[] | null
  goalKey: string
  task: { status: 'open' | 'in_progress' | 'done'; goalKey: string | null } | null
}

/** The one rule for the next action: an unfinished task tied to the chosen goal. The write and the list of choices both use it. */
export function isNextActionCandidate(task: { status: 'open' | 'in_progress' | 'done'; goalKey: string | null } | null, goalKey: string): boolean {
  return !!task && task.status !== 'done' && task.goalKey === goalKey
}

/** Rule 3: exactly one owner, one goal, one next action, each checked against the cooperative's own records. */
export function checkQuickWinFacts(f: QuickWinFacts): Refusal | null {
  if (!f.activeUserIds.includes(f.ownerUserId)) return refuse('OWNER_NOT_ELIGIBLE', 'Người phụ trách phải là trưởng HTX, cán bộ hoặc kế toán đang hoạt động của HTX.')
  if (f.backupUserId !== null) {
    if (f.backupUserId === f.ownerUserId) return refuse('BACKUP_IS_OWNER', 'Người dự phòng phải khác người phụ trách.')
    if (!f.activeUserIds.includes(f.backupUserId)) return refuse('BACKUP_NOT_ELIGIBLE', 'Người dự phòng phải là trưởng HTX, cán bộ hoặc kế toán đang hoạt động của HTX.')
  }
  if (!f.adoptedGoalKeys?.includes(f.goalKey)) return refuse('GOAL_NOT_ADOPTED', 'Mục tiêu phải nằm trong kế hoạch mùa vụ HTX đã thông qua.')
  if (!isNextActionCandidate(f.task, f.goalKey)) {
    return refuse('NEXT_ACTION_INVALID', 'Việc tiếp theo phải là một việc của HTX chưa xong và gắn đúng mục tiêu đã chọn.')
  }
  return null
}

/** Rule 4: only a task closed as `done` counts (not `source_closed`, not handed to the staff app); a task that needs acceptance is `done` once accepted. */
export function checkReviewReadiness(task: { status: 'open' | 'in_progress' | 'done'; closedReason: string | null } | null): Refusal | null {
  if (task && task.status === 'done' && task.closedReason === 'done') return null
  return refuse('NEXT_ACTION_NOT_DONE', 'Việc tiếp theo chưa hoàn thành (hoặc đã đóng không phải do làm xong): hoàn thành và nghiệm thu việc đó trước khi xem xét.')
}

export type GrowthGateInput = {
  baselineStatus: DataProvenance
  afterStatus: DataProvenance
  evidenceP: JourneyEvidenceState
  evidenceD: JourneyEvidenceState
}
export type GrowthGateResult = { expansionAllowed: boolean; reasons: string[]; remedy: 'strengthen_process' | 'collect_data' | null }

/** Rule 5: expansion only on a real baseline, a real after and verified P and D evidence. The remedy asks for process first, then data. */
export function evaluateGrowthGate(i: GrowthGateInput): GrowthGateResult {
  const reasons: string[] = []
  if (i.baselineStatus !== 'real') reasons.push('BASELINE_NOT_REAL')
  if (i.afterStatus !== 'real') reasons.push('AFTER_NOT_REAL')
  if (i.evidenceP !== 'verified') reasons.push('P_EVIDENCE_NOT_VERIFIED')
  if (i.evidenceD !== 'verified') reasons.push('D_EVIDENCE_NOT_VERIFIED')
  if (reasons.length === 0) return { expansionAllowed: true, reasons, remedy: null }
  return { expansionAllowed: false, reasons, remedy: i.evidenceP !== 'verified' ? 'strengthen_process' : 'collect_data' }
}

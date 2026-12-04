// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HpdiMiniAssessmentRepository } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'
import { HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, HPDI_MINI_WARNING_VI } from '@/domain/hpdi/hpdi-mini'
import { parseAssigneeRef } from '@/domain/agent/staff-assignee'
import { PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
import { seasonOfDay } from '@/domain/agent/strategy'
import { vnDayOf } from '@/domain/shared/local-day'
import {
  checkMeasure,
  checkQuickWinFacts,
  checkReviewReadiness,
  checkSnapshotFresh,
  checkStageOrder,
  evaluateGrowthGate,
  isNextActionCandidate,
  positionFor,
  type GrowthGateResult,
  type JourneyDecision,
  type JourneyEvidenceState,
  type JourneyRecord,
  type JourneyStage,
  type PainRecord,
  type Refusal,
} from '@/domain/dx-journey/journey-rules'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'

/** The cooperative and the person come from the session. */
export type JourneyViewer = { htxCode: string; htxProfileId: string; userId: string }

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never
export type NewJourneyRecord = DistributiveOmit<JourneyRecord, 'id' | 'recordedAt'>

export type JourneyInput =
  | { stage: 'assessment' }
  | {
      stage: 'pain'
      painVi: string
      metricNameVi: string
      metricUnit: string
      metricWindowDays: number
      metricSourceVi: string
      baselineValue: number | null
      dataStatus: DataProvenance
      stopCriteriaVi: string
      sponsorUserId: string
    }
  | { stage: 'quick_win'; ownerUserId: string; backupUserId: string | null; goalKey: string; nextActionTaskId: string }
  | { stage: 'review'; afterValue: number | null; dataStatus: DataProvenance; decision: JourneyDecision; decisionNoteVi: string }

/** The journey's own table. A unique violation on (cooperative, cycle, seq) must surface as a ConflictError (409), never a 500. */
export interface JourneyStore {
  /** The records of the newest cycle, by `seq`; empty when the cooperative has none. */
  currentCycle(htxCode: string): Promise<JourneyRecord[]>
  /** Records of cycles before `beforeCycle`, newest first. */
  earlier(htxCode: string, beforeCycle: number, limit: number): Promise<JourneyRecord[]>
  append(row: NewJourneyRecord): Promise<JourneyRecord>
}

export type JourneyTask = { id: string; titleVi: string; assigneeName: string; status: 'open' | 'in_progress' | 'done'; closedReason: string | null; goalKey: string | null }

/** Reads of other tables, always for one cooperative. */
export interface JourneyReaders {
  /** The goals of the plan adopted for `season` (the current one); null when there is none. */
  adoptedGoals(htxCode: string, season: string): Promise<{ key: string; labelVi: string }[] | null>
  task(htxCode: string, id: string): Promise<JourneyTask | null>
  /** Unfinished tasks of the cooperative tied to one of `goalKeys`, by due date then creation, at most `limit`. A superset is fine: the service filters with the write's own rule. */
  openTasksOfGoals(htxCode: string, goalKeys: readonly string[], limit: number): Promise<JourneyTask[]>
}

/** Where the evidence behind the P (process) and D (data) axes comes from. */
export interface JourneyEvidenceSource {
  evidenceOf(htxCode: string): Promise<{ P: JourneyEvidenceState; D: JourneyEvidenceState }>
}

/**
 * The only source today. The Product Owner has not said what counts as measured evidence for P and D, so none is invented: both answer
 * "missing", which keeps the growth gate shut. The day a real source exists, only this adapter is replaced.
 */
export class MissingJourneyEvidenceSource implements JourneyEvidenceSource {
  async evidenceOf(): Promise<{ P: JourneyEvidenceState; D: JourneyEvidenceState }> {
    return { P: 'missing', D: 'missing' }
  }
}

export const EARLIER_RECORDS_MAX = 50
export const CHOICE_TASKS_MAX = 200

const GATE_CLOSED_VI =
  'Chưa có bằng chứng đo được cho quy trình và dữ liệu nên chưa mở rộng được. Hãy ghi quyết định "giữ lại" hoặc "dừng".'

type Deps = {
  store: JourneyStore
  readers: JourneyReaders
  snapshots: Pick<HpdiMiniAssessmentRepository, 'latestSnapshot'>
  directory: Pick<StaffAssigneeDirectory, 'usersStrictWithRoles'>
  evidence: JourneyEvidenceSource
  now?: () => Date
}

/** What the quick-win step accepts today: the people (owner, backup and sponsor are the same set), the goals of the adopted plan, and the tasks that may be the next action. */
export type JourneyChoices = {
  people: { userId: string; name: string | null; role: string }[]
  goals: { key: string; labelVi: string }[] | null
  tasks: { id: string; titleVi: string; assigneeName: string; status: JourneyTask['status']; goalKey: string }[]
  tasksPartial: boolean
}

export type JourneyRecordView = JourneyRecord | (JourneyRecord & { assessmentLabelVi: string; warningVi: string; isOfficialScore: false })

export type JourneyOverview = {
  cycleNo: number | null
  stage: JourneyStage | null
  records: JourneyRecordView[]
  current: {
    owner: string | null
    ownerName: string | null
    backup: string | null
    backupName: string | null
    sponsor: string | null
    sponsorName: string | null
    goal: { key: string; labelVi: string | null } | null
    metric: { nameVi: string; unit: string; windowDays: number; sourceVi: string; baselineValue: number | null; baselineStatus: DataProvenance } | null
    nextAction: { taskId: string; titleVi: string | null; status: string | null; closedReason: string | null } | null
  }
  reviewDue: boolean
  gate: GrowthGateResult & { baselineStatus: DataProvenance; afterStatus: DataProvenance; evidence: { P: JourneyEvidenceState; D: JourneyEvidenceState } }
  blockers: string[]
  earlier: { records: JourneyRecordView[]; more: boolean }
}

const lastOf = <S extends JourneyStage>(records: JourneyRecord[], stage: S) =>
  [...records].reverse().find((r): r is Extract<JourneyRecord, { stage: S }> => r.stage === stage)

/** The DX Journey (WP10-02): applies the rules of the domain, reads the other tables it needs, appends one record. Never installs an app, never calls a model. */
export class DxJourneyService {
  private readonly now: () => Date
  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? (() => new Date())
  }

  async record(viewer: JourneyViewer, input: JourneyInput): Promise<JourneyRecordView> {
    return view(await this.append(viewer, input))
  }

  private async append(viewer: JourneyViewer, input: JourneyInput): Promise<JourneyRecord> {
    const cycle = await this.deps.store.currentCycle(viewer.htxCode)
    this.assert(checkStageOrder(input.stage, cycle[cycle.length - 1]?.stage ?? null))
    const base = { htxCode: viewer.htxCode, recordedBy: viewer.userId, ...positionFor(input.stage, cycle) }
    switch (input.stage) {
      case 'assessment': {
        const snapshot = await this.deps.snapshots.latestSnapshot(viewer.htxProfileId)
        this.assert(checkSnapshotFresh(snapshot?.assessedAt ?? null, this.now()))
        return this.deps.store.append({
          ...base, stage: 'assessment', assessmentSnapshotId: snapshot!.id, formulaVersion: snapshot!.formulaMethodId, miniVersion: snapshot!.miniMethodId, dataStatus: snapshot!.dataStatus,
        })
      }
      case 'pain': {
        this.assert(checkMeasure(input.baselineValue, input.dataStatus))
        if (!(await this.activeUserIds(viewer.htxCode)).includes(input.sponsorUserId)) {
          this.assert({ code: 'SPONSOR_NOT_ELIGIBLE', message: 'Người bảo trợ phải là trưởng HTX, cán bộ hoặc kế toán đang hoạt động của HTX.' })
        }
        return this.deps.store.append({
          ...base, stage: 'pain', dataStatus: input.dataStatus, painVi: input.painVi, metricNameVi: input.metricNameVi, metricUnit: input.metricUnit,
          metricWindowDays: input.metricWindowDays, metricSourceVi: input.metricSourceVi, baselineValue: input.baselineValue, stopCriteriaVi: input.stopCriteriaVi, sponsorUserId: input.sponsorUserId,
        })
      }
      case 'quick_win': {
        const goals = await this.deps.readers.adoptedGoals(viewer.htxCode, this.season())
        const task = await this.deps.readers.task(viewer.htxCode, input.nextActionTaskId)
        this.assert(
          checkQuickWinFacts({
            ownerUserId: input.ownerUserId, backupUserId: input.backupUserId, activeUserIds: await this.activeUserIds(viewer.htxCode),
            adoptedGoalKeys: goals?.map((g) => g.key) ?? null, goalKey: input.goalKey, task,
          })
        )
        // The metric of the quick win is the one recorded at pain, so its status is the pain's.
        const painStatus = lastOf(cycle, 'pain')!.dataStatus
        return this.deps.store.append({ ...base, stage: 'quick_win', ownerUserId: input.ownerUserId, backupUserId: input.backupUserId, goalKey: input.goalKey, nextActionTaskId: input.nextActionTaskId, dataStatus: painStatus })
      }
      case 'review': {
        this.assert(checkMeasure(input.afterValue, input.dataStatus))
        const quickWin = lastOf(cycle, 'quick_win')!
        this.assert(checkReviewReadiness(await this.deps.readers.task(viewer.htxCode, quickWin.nextActionTaskId)))
        if (input.decision === 'integrate') {
          const gate = await this.gate(viewer.htxCode, cycle, input.dataStatus)
          if (!gate.expansionAllowed) throw new UnprocessableError('GROWTH_GATE_CLOSED', GATE_CLOSED_VI, { reasons: gate.reasons, remedy: gate.remedy })
        }
        return this.deps.store.append({ ...base, stage: 'review', afterValue: input.afterValue, decision: input.decision, decisionNoteVi: input.decisionNoteVi, decidedBy: viewer.userId, dataStatus: input.dataStatus })
      }
    }
  }

  /** Read only. Uses the readers and the rules `append` validates with, so the lists cannot offer what the write refuses. */
  async choices(viewer: JourneyViewer): Promise<JourneyChoices> {
    const { htxCode } = viewer
    const users = await this.activeUsers(htxCode)
    const goals = await this.deps.readers.adoptedGoals(htxCode, this.season())
    const candidates = goals ? await this.deps.readers.openTasksOfGoals(htxCode, goals.map((g) => g.key), CHOICE_TASKS_MAX + 1) : []
    const accepted = candidates.filter((t) => t.goalKey !== null && isNextActionCandidate(t, t.goalKey))
    return {
      people: users.map((u) => ({ userId: parseAssigneeRef(u.ref).ref, name: u.name?.trim() ? u.name : null, role: u.role })),
      goals,
      tasks: accepted.slice(0, CHOICE_TASKS_MAX).map((t) => ({ id: t.id, titleVi: t.titleVi, assigneeName: t.assigneeName, status: t.status, goalKey: t.goalKey! })),
      tasksPartial: accepted.length > CHOICE_TASKS_MAX,
    }
  }

  async overview(viewer: JourneyViewer): Promise<JourneyOverview> {
    const { htxCode } = viewer
    const cycle = await this.deps.store.currentCycle(htxCode)
    const stage = cycle[cycle.length - 1]?.stage ?? null
    const cycleNo = cycle[0]?.cycleNo ?? null
    const earlier = cycleNo === null ? [] : await this.deps.store.earlier(htxCode, cycleNo, EARLIER_RECORDS_MAX + 1)
    const pain = lastOf(cycle, 'pain')
    const quickWin = lastOf(cycle, 'quick_win')
    const review = lastOf(cycle, 'review')
    const goals = quickWin || stage === 'pain' ? await this.deps.readers.adoptedGoals(htxCode, this.season()) : null
    const task = quickWin ? await this.deps.readers.task(htxCode, quickWin.nextActionTaskId) : null

    // A name is a courtesy: a person who is no longer active, or a directory that cannot be asked, gives null and never fails the read.
    const named = [quickWin?.ownerUserId, quickWin?.backupUserId, pain?.sponsorUserId].filter((id): id is string => !!id)
    const names = named.length > 0 ? await this.activeNames(htxCode) : new Map<string, string>()
    const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null)

    const blockers: string[] = []
    if (stage === null || stage === 'review') {
      const snapshot = await this.deps.snapshots.latestSnapshot(viewer.htxProfileId)
      const refused = checkSnapshotFresh(snapshot?.assessedAt ?? null, this.now())
      if (refused) blockers.push(refused.code)
    } else if (stage === 'pain' && !goals) blockers.push('GOAL_NOT_ADOPTED')
    else if (stage === 'quick_win') {
      const refused = checkReviewReadiness(task)
      if (refused) blockers.push(refused.code)
    }

    return {
      cycleNo,
      stage,
      records: cycle.map(view),
      current: {
        owner: quickWin?.ownerUserId ?? null,
        ownerName: nameOf(quickWin?.ownerUserId),
        backup: quickWin?.backupUserId ?? null,
        backupName: nameOf(quickWin?.backupUserId),
        sponsor: pain?.sponsorUserId ?? null,
        sponsorName: nameOf(pain?.sponsorUserId),
        goal: quickWin ? { key: quickWin.goalKey, labelVi: goals?.find((g) => g.key === quickWin.goalKey)?.labelVi ?? null } : null,
        metric: pain ? metricOf(pain) : null,
        nextAction: quickWin ? { taskId: quickWin.nextActionTaskId, titleVi: task?.titleVi ?? null, status: task?.status ?? null, closedReason: task?.closedReason ?? null } : null,
      },
      reviewDue: stage === 'quick_win' && checkReviewReadiness(task) === null,
      gate: await this.gate(htxCode, cycle, review?.dataStatus ?? 'insufficient_evidence'),
      blockers,
      earlier: { records: earlier.slice(0, EARLIER_RECORDS_MAX).map(view), more: earlier.length > EARLIER_RECORDS_MAX },
    }
  }

  private async gate(htxCode: string, cycle: JourneyRecord[], afterStatus: DataProvenance) {
    const evidence = await this.deps.evidence.evidenceOf(htxCode)
    const baselineStatus = lastOf(cycle, 'pain')?.dataStatus ?? 'insufficient_evidence'
    return { ...evaluateGrowthGate({ baselineStatus, afterStatus, evidenceP: evidence.P, evidenceD: evidence.D }), baselineStatus, afterStatus, evidence }
  }

  private async activeNames(htxCode: string): Promise<Map<string, string>> {
    try {
      const users = await this.deps.directory.usersStrictWithRoles(htxCode, ['manager', 'officer', 'accountant'])
      return new Map(users.map((u) => [parseAssigneeRef(u.ref).ref, u.name]))
    } catch (error) {
      if (error instanceof PolicyCheckUnavailableError) return new Map()
      throw error
    }
  }

  private season(): string {
    return seasonOfDay(vnDayOf(this.now()))
  }

  private activeUsers(htxCode: string) {
    return this.deps.directory.usersStrictWithRoles(htxCode, ['manager', 'officer', 'accountant'])
  }

  private async activeUserIds(htxCode: string): Promise<string[]> {
    return (await this.activeUsers(htxCode)).map((u) => parseAssigneeRef(u.ref).ref)
  }

  private assert(refusal: Refusal | null): void {
    if (refusal) throw new UnprocessableError(refusal.code, refusal.message)
  }
}

const metricOf = (p: PainRecord) => ({ nameVi: p.metricNameVi, unit: p.metricUnit, windowDays: p.metricWindowDays, sourceVi: p.metricSourceVi, baselineValue: p.baselineValue, baselineStatus: p.dataStatus })

/** An assessment record always carries the fixed HPDI-Mini label and warning, and is never an official score. */
function view(r: JourneyRecord): JourneyRecordView {
  return r.stage === 'assessment' ? { ...r, assessmentLabelVi: HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, warningVi: HPDI_MINI_WARNING_VI, isOfficialScore: false } : r
}

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  DxJourneyService,
  MissingJourneyEvidenceSource,
  type JourneyReaders,
  type JourneyStore,
  type JourneyViewer,
  type NewJourneyRecord,
} from '@/application/dx-journey/DxJourneyService'
import { PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
import type { JourneyRecord } from '@/domain/dx-journey/journey-rules'

const NOW = new Date('2026-12-04T00:00:00Z')
const viewer: JourneyViewer = { htxCode: 'TC', htxProfileId: 'p1', userId: 'u1' }
const TASK = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const GOAL = 'journal_on_time_rate'

class FakeStore implements JourneyStore {
  rows: JourneyRecord[] = []
  async currentCycle(htx: string) {
    const mine = this.rows.filter((r) => r.htxCode === htx)
    const top = Math.max(0, ...mine.map((r) => r.cycleNo))
    return mine.filter((r) => r.cycleNo === top).sort((a, b) => a.seq - b.seq)
  }
  async earlier(htx: string, before: number, limit: number) {
    return this.rows.filter((r) => r.htxCode === htx && r.cycleNo < before).sort((a, b) => b.cycleNo - a.cycleNo || b.seq - a.seq).slice(0, limit)
  }
  async append(row: NewJourneyRecord) {
    const made = { ...row, id: `r${this.rows.length + 1}`, recordedAt: NOW.toISOString() } as JourneyRecord
    this.rows.push(made)
    return made
  }
}

const setup = (over: { now?: Date; snapshotAt?: Date | null; goals?: { key: string; labelVi: string }[] | null; task?: { status: 'open' | 'in_progress' | 'done'; closedReason: string | null; goalKey: string | null } | null } = {}) => {
  const store = new FakeStore()
  const state = {
    snapshotAt: over.snapshotAt === undefined ? new Date('2026-11-20T00:00:00Z') : over.snapshotAt,
    goals: over.goals === undefined ? [{ key: GOAL, labelVi: 'Nhật ký đúng hạn' }] : over.goals,
    directoryError: null as Error | null,
    directoryCalls: 0,
    seasons: [] as string[],
    task: over.task === undefined ? { status: 'open' as const, closedReason: null, goalKey: GOAL } : over.task,
  }
  const readers: JourneyReaders = {
    adoptedGoals: async (_htx, season) => { state.seasons.push(season); return state.goals },
    task: async (_htx, id) => (state.task && id === TASK ? { id, titleVi: 'Chốt sổ nhật ký', assigneeName: 'An', ...state.task } : null),
    openTasksOfGoals: async () => [],
  }
  const svc = new DxJourneyService({
    store,
    readers,
    snapshots: { latestSnapshot: async () => (state.snapshotAt ? ({ id: 's1', assessedAt: state.snapshotAt, dataStatus: 'real', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0' } as never) : null) },
    directory: { usersStrictWithRoles: async () => { state.directoryCalls++; return state.directoryError ? Promise.reject(state.directoryError) : ([{ ref: 'user:u1', name: 'An' }, { ref: 'user:u2', name: 'Bình' }, { ref: 'user:u3', name: 'Chi' }] as never) } },
    evidence: new MissingJourneyEvidenceSource(),
    now: () => over.now ?? NOW,
  })
  return { svc, store, state }
}

const pain = (over: Record<string, unknown> = {}) => ({
  stage: 'pain' as const, painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày chốt kỳ', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
  baselineValue: 12, dataStatus: 'real' as const, stopCriteriaVi: 'Dừng nếu sau 30 ngày không giảm', sponsorUserId: 'u2', ...over,
})
const quickWin = (over: Record<string, unknown> = {}) => ({ stage: 'quick_win' as const, ownerUserId: 'u1', backupUserId: null, goalKey: GOAL, nextActionTaskId: TASK, ...over })
const review = (over: Record<string, unknown> = {}) => ({ stage: 'review' as const, afterValue: 8, dataStatus: 'real' as const, decision: 'hold' as const, decisionNoteVi: 'Giữ nguyên', ...over })

async function walkTo(svc: DxJourneyService, stage: 'assessment' | 'pain' | 'quick_win') {
  await svc.record(viewer, { stage: 'assessment' })
  if (stage === 'assessment') return
  await svc.record(viewer, pain())
  if (stage === 'pain') return
  await svc.record(viewer, quickWin())
}
const code = (p: Promise<unknown>) => p.then(() => null, (e: UnprocessableError) => e.code)

describe('record: the whole walk', () => {
  it('answers a new assessment with the HPDI-Mini label, the warning and no official score', async () => {
    const { svc } = setup()
    expect(await svc.record(viewer, { stage: 'assessment' })).toMatchObject({ assessmentLabelVi: 'Mức HPDI-Mini (tự đánh giá)', warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng', isOfficialScore: false })
  })

  it('walks assessment, pain, quick win and a hold review, one cycle, seq 1..4', async () => {
    const { svc, state } = setup()
    const a = await svc.record(viewer, { stage: 'assessment' })
    expect(a).toMatchObject({ cycleNo: 1, seq: 1, stage: 'assessment', assessmentSnapshotId: 's1', formulaVersion: 'hpdi-formula@1.0.0', miniVersion: 'hpdi-mini@1.0.0', dataStatus: 'real', recordedBy: 'u1' })
    expect(await svc.record(viewer, pain())).toMatchObject({ seq: 2, stage: 'pain', baselineValue: 12, dataStatus: 'real' })
    expect(await svc.record(viewer, quickWin())).toMatchObject({ seq: 3, stage: 'quick_win', dataStatus: 'real' })
    state.task = { status: 'done', closedReason: 'done', goalKey: GOAL }
    expect(await svc.record(viewer, review())).toMatchObject({ seq: 4, stage: 'review', decision: 'hold', decidedBy: 'u1' })
  })

  it('records pain again as a new version and keeps the old one', async () => {
    const { svc, store } = setup()
    await walkTo(svc, 'pain')
    await svc.record(viewer, pain({ painVi: 'Phiên bản hai' }))
    expect(store.rows.filter((r) => r.stage === 'pain')).toHaveLength(2)
  })

  it('opens a new cycle after a stop and keeps the history of the old one', async () => {
    const { svc, store, state } = setup()
    await walkTo(svc, 'quick_win')
    state.task = { status: 'done', closedReason: 'done', goalKey: GOAL }
    await svc.record(viewer, review({ decision: 'stop' }))
    expect(await svc.record(viewer, { stage: 'assessment' })).toMatchObject({ cycleNo: 2, seq: 1 })
    expect(store.rows.filter((r) => r.cycleNo === 1)).toHaveLength(4)
  })

  it.each([
    ['pain at the start', async (svc: DxJourneyService) => svc.record(viewer, pain())],
    ['a quick win right after the assessment', async (svc: DxJourneyService) => { await svc.record(viewer, { stage: 'assessment' }); return svc.record(viewer, quickWin()) }],
    ['a review right after the pain', async (svc: DxJourneyService) => { await walkTo(svc, 'pain'); return svc.record(viewer, review()) }],
    ['a second assessment inside an open cycle', async (svc: DxJourneyService) => { await svc.record(viewer, { stage: 'assessment' }); return svc.record(viewer, { stage: 'assessment' }) }],
  ])('refuses %s with 422', async (_label, run) => {
    const { svc } = setup()
    expect(await code(run(svc))).toBe('JOURNEY_STAGE_NOT_ALLOWED')
  })
})

describe('assessment (rule 1)', () => {
  it('needs a snapshot of the cooperative', async () => {
    const { svc, store } = setup({ snapshotAt: null })
    expect(await code(svc.record(viewer, { stage: 'assessment' }))).toBe('ASSESSMENT_REQUIRED')
    expect(store.rows).toHaveLength(0)
  })
  it('accepts a snapshot exactly 90 days old and refuses one 91 days old', async () => {
    expect((await setup({ snapshotAt: new Date(NOW.getTime() - 90 * 86_400_000) }).svc.record(viewer, { stage: 'assessment' })).stage).toBe('assessment')
    expect(await code(setup({ snapshotAt: new Date(NOW.getTime() - 91 * 86_400_000) }).svc.record(viewer, { stage: 'assessment' }))).toBe('ASSESSMENT_REQUIRED')
  })
})

describe('pain', () => {
  it('stores an unmeasured baseline as insufficient evidence with no value, never 0', async () => {
    const { svc } = setup()
    await svc.record(viewer, { stage: 'assessment' })
    expect(await svc.record(viewer, pain({ baselineValue: null, dataStatus: 'insufficient_evidence' }))).toMatchObject({ baselineValue: null, dataStatus: 'insufficient_evidence' })
  })
  it('refuses a null value marked real, a value marked insufficient, and a sponsor who is not a member', async () => {
    const { svc } = setup()
    await svc.record(viewer, { stage: 'assessment' })
    expect(await code(svc.record(viewer, pain({ baselineValue: null })))).toBe('MEASURE_INCONSISTENT')
    expect(await code(svc.record(viewer, pain({ dataStatus: 'insufficient_evidence' })))).toBe('MEASURE_INCONSISTENT')
    expect(await code(svc.record(viewer, pain({ sponsorUserId: 'farmer9' })))).toBe('SPONSOR_NOT_ELIGIBLE')
  })
})

describe('quick win (rule 3)', () => {
  it.each([
    ['an owner who is not a member', { ownerUserId: 'farmer9' }, undefined, 'OWNER_NOT_ELIGIBLE'],
    ['a backup equal to the owner', { backupUserId: 'u1' }, undefined, 'BACKUP_IS_OWNER'],
    ['a goal outside the adopted plan', { goalKey: 'other_goal' }, undefined, 'GOAL_NOT_ADOPTED'],
    ['no adopted plan', {}, { goals: null }, 'GOAL_NOT_ADOPTED'],
    ['a task of another goal', {}, { task: { status: 'open' as const, closedReason: null, goalKey: 'x' } }, 'NEXT_ACTION_INVALID'],
    ['a done task', {}, { task: { status: 'done' as const, closedReason: 'done', goalKey: GOAL } }, 'NEXT_ACTION_INVALID'],
    ['a task that does not exist', { nextActionTaskId: '4f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f12' }, undefined, 'NEXT_ACTION_INVALID'],
  ])('refuses %s', async (_label, body, world, expected) => {
    const { svc } = setup(world)
    await walkTo(svc, 'pain')
    expect(await code(svc.record(viewer, quickWin(body)))).toBe(expected)
  })
  it('takes the baseline status of the pain it follows', async () => {
    const { svc } = setup()
    await svc.record(viewer, { stage: 'assessment' })
    await svc.record(viewer, pain({ baselineValue: null, dataStatus: 'insufficient_evidence' }))
    expect(await svc.record(viewer, quickWin({ backupUserId: 'u2' }))).toMatchObject({ dataStatus: 'insufficient_evidence', backupUserId: 'u2' })
  })
})

describe('review (rules 4 and 5)', () => {
  it.each([
    ['open', { status: 'open' as const, closedReason: null, goalKey: GOAL }],
    ['closed because its source closed', { status: 'done' as const, closedReason: 'source_closed', goalKey: GOAL }],
  ])('is refused while the task is %s', async (_label, task) => {
    const { svc, state } = setup()
    await walkTo(svc, 'quick_win')
    state.task = task
    expect(await code(svc.record(viewer, review()))).toBe('NEXT_ACTION_NOT_DONE')
  })

  it('refuses integrate today (no measured P and D evidence) with a plain sentence, and records hold and stop', async () => {
    const { svc, state, store } = setup()
    await walkTo(svc, 'quick_win')
    state.task = { status: 'done', closedReason: 'done', goalKey: GOAL }
    const refused = await svc.record(viewer, review({ decision: 'integrate' })).then(() => null, (e: UnprocessableError) => e)
    expect(refused?.code).toBe('GROWTH_GATE_CLOSED')
    expect(refused?.message).toMatch(/quy trình|dữ liệu/)
    expect(store.rows.some((r) => r.stage === 'review')).toBe(false)
    await svc.record(viewer, review({ decision: 'stop' }))
    expect(store.rows.filter((r) => r.stage === 'review')).toHaveLength(1)
  })

  it('refuses a null after value marked real', async () => {
    const { svc, state } = setup()
    await walkTo(svc, 'quick_win')
    state.task = { status: 'done', closedReason: 'done', goalKey: GOAL }
    expect(await code(svc.record(viewer, review({ afterValue: null })))).toBe('MEASURE_INCONSISTENT')
  })
})

describe('overview', () => {
  it('gives the names of the owner, backup and sponsor, and null when a person is not active or the directory is down', async () => {
    const { svc, state } = setup()
    await svc.record(viewer, { stage: 'assessment' })
    await svc.record(viewer, pain({ sponsorUserId: 'u2' }))
    await svc.record(viewer, quickWin({ backupUserId: 'u3' }))
    expect((await svc.overview(viewer)).current).toMatchObject({ owner: 'u1', ownerName: 'An', backup: 'u3', backupName: 'Chi', sponsor: 'u2', sponsorName: 'Bình' })
    state.directoryError = new PolicyCheckUnavailableError()
    expect((await svc.overview(viewer)).current).toMatchObject({ owner: 'u1', ownerName: null, sponsor: 'u2', sponsorName: null })
  })

  it('lets any other directory error propagate', async () => {
    const { svc, state } = setup()
    await walkTo(svc, 'quick_win')
    state.directoryError = new TypeError('bug')
    await expect(svc.overview(viewer)).rejects.toThrow(TypeError)
  })

  it('does not ask the directory when the cycle names nobody', async () => {
    const { svc, state } = setup()
    await svc.overview(viewer)
    await svc.record(viewer, { stage: 'assessment' })
    state.directoryCalls = 0
    await svc.overview(viewer)
    expect(state.directoryCalls).toBe(0)
  })

  it('asks for the plan of the current season (Vietnam day of now)', async () => {
    // 18:00 UTC on 31 December is already 1 January in Vietnam, so a UTC day would give 2026-Q4.
    const { svc, state } = setup({ now: new Date('2026-12-31T18:00:00Z'), snapshotAt: new Date('2026-12-30T00:00:00Z') })
    await walkTo(svc, 'quick_win')
    expect(state.seasons.length).toBeGreaterThan(0)
    expect(state.seasons.every((s) => s === '2027-Q1')).toBe(true)
  })

  it('is empty for a cooperative that never started, and says an assessment is needed when there is no snapshot', async () => {
    const { svc } = setup({ snapshotAt: null })
    const o = await svc.overview(viewer)
    expect(o).toMatchObject({ cycleNo: null, stage: null, records: [], reviewDue: false, blockers: ['ASSESSMENT_REQUIRED'], earlier: { records: [], more: false } })
  })

  it('derives the one-of-each block, reviewDue and the closed gate', async () => {
    const { svc, state } = setup()
    await walkTo(svc, 'quick_win')
    let o = await svc.overview(viewer)
    expect(o).toMatchObject({ cycleNo: 1, stage: 'quick_win', reviewDue: false, blockers: ['NEXT_ACTION_NOT_DONE'] })
    expect(o.current).toMatchObject({
      owner: 'u1', backup: null, goal: { key: GOAL, labelVi: 'Nhật ký đúng hạn' },
      metric: { nameVi: 'Số ngày chốt kỳ', unit: 'ngày', windowDays: 30, sourceVi: 'Sổ kế toán', baselineValue: 12, baselineStatus: 'real' },
      nextAction: { taskId: TASK, titleVi: 'Chốt sổ nhật ký', status: 'open' },
    })
    expect(o.gate).toMatchObject({ expansionAllowed: false, remedy: 'strengthen_process', evidence: { P: 'missing', D: 'missing' } })
    expect(o.gate.reasons).toEqual(expect.arrayContaining(['AFTER_NOT_REAL', 'P_EVIDENCE_NOT_VERIFIED', 'D_EVIDENCE_NOT_VERIFIED']))
    state.task = { status: 'done', closedReason: 'done', goalKey: GOAL }
    o = await svc.overview(viewer)
    expect(o).toMatchObject({ reviewDue: true, blockers: [] })
    await svc.record(viewer, review())
    expect((await svc.overview(viewer)).reviewDue).toBe(false)
  })

  it('shows the fixed label and warning on an assessment record and never an official score', async () => {
    const { svc } = setup()
    await walkTo(svc, 'assessment')
    const [a] = (await svc.overview(viewer)).records
    expect(a).toMatchObject({ assessmentLabelVi: 'Mức HPDI-Mini (tự đánh giá)', warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng', isOfficialScore: false })
  })

  it('lists earlier cycles newest first, cut at 50 records with more: true', async () => {
    const { svc, store } = setup()
    for (let cycle = 1; cycle <= 14; cycle++) {
      for (let seq = 1; seq <= 4; seq++) store.rows.push({ id: `c${cycle}s${seq}`, htxCode: 'TC', cycleNo: cycle, seq, stage: 'assessment', recordedAt: 't', recordedBy: 'u', dataStatus: 'real', assessmentSnapshotId: 's', formulaVersion: 'f', miniVersion: 'm' })
    }
    const o = await svc.overview(viewer)
    expect(o.cycleNo).toBe(14)
    expect(o.earlier.records).toHaveLength(50)
    expect(o.earlier.more).toBe(true)
    expect(o.earlier.records[0]).toMatchObject({ cycleNo: 13, seq: 4 })
  })
})

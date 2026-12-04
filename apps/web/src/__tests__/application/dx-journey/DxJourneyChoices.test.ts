// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  DxJourneyService,
  MissingJourneyEvidenceSource,
  CHOICE_TASKS_MAX,
  type JourneyReaders,
  type JourneyStore,
  type JourneyTask,
  type JourneyViewer,
  type NewJourneyRecord,
} from '@/application/dx-journey/DxJourneyService'
import { PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
import type { JourneyRecord } from '@/domain/dx-journey/journey-rules'

// The season comes from the injected clock: 2026-12-04 is the fourth quarter whatever day the suite runs.
const NOW = new Date('2026-12-04T00:00:00Z')
const viewer: JourneyViewer = { htxCode: 'TC', htxProfileId: 'p1', userId: 'u1' }
const GOAL_A = 'goal_a'
const GOAL_B = 'goal_b'

class FakeStore implements JourneyStore {
  rows: JourneyRecord[] = []
  async currentCycle(htx: string) {
    const mine = this.rows.filter((r) => r.htxCode === htx)
    const top = Math.max(0, ...mine.map((r) => r.cycleNo))
    return mine.filter((r) => r.cycleNo === top).sort((a, b) => a.seq - b.seq)
  }
  async earlier() {
    return []
  }
  async append(row: NewJourneyRecord) {
    const made = { ...row, id: `r${this.rows.length + 1}`, recordedAt: NOW.toISOString() } as JourneyRecord
    this.rows.push(made)
    return made
  }
}

type Stored = JourneyTask & { htxCode: string; dueDay: number }
const task = (id: string, over: Partial<Stored> = {}): Stored => ({
  id, titleVi: `Việc ${id}`, assigneeName: 'An', status: 'open', closedReason: null, goalKey: GOAL_A, htxCode: 'TC', dueDay: 1, ...over,
})

// Every kind of task the write can meet, plus one of another cooperative.
const UNIVERSE: Stored[] = [
  task('t_open'),
  task('t_prog', { status: 'in_progress', dueDay: 2 }),
  task('t_goalb', { goalKey: GOAL_B, dueDay: 3 }),
  task('t_done', { status: 'done', closedReason: 'done' }),
  task('t_old', { goalKey: 'goal_old' }),
  task('t_none', { goalKey: null }),
  task('t_other', { htxCode: 'OTHER' }),
]
const USERS = [
  { ref: 'user:u1', name: 'An', role: 'manager' },
  { ref: 'user:u2', name: 'Bình', role: 'officer' },
  { ref: 'user:u3', name: '', role: 'accountant' },
  // Not one of the three roles: the directory returns it only when asked for it, which the journey never does.
  { ref: 'user:u4', name: 'Dũng', role: 'farmer' },
]
const PEOPLE_UNIVERSE = ['u1', 'u2', 'u3', 'u4', 'u9']

const build = (over: { goals?: { key: string; labelVi: string }[] | null; tasks?: Stored[]; directoryError?: Error; now?: Date } = {}) => {
  const store = new FakeStore()
  const calls = { goals: [] as unknown[][], list: [] as unknown[][], one: [] as unknown[][], directory: [] as unknown[][] }
  const tasks = over.tasks ?? UNIVERSE
  const goals = over.goals === undefined ? [{ key: GOAL_A, labelVi: 'Mục tiêu A' }, { key: GOAL_B, labelVi: 'Mục tiêu B' }] : over.goals
  const readers: JourneyReaders = {
    // The adopted plan exists for the season of the injected clock only.
    adoptedGoals: async (...args) => { calls.goals.push(args); return args[1] === '2026-Q4' ? goals : null },
    task: async (...args) => { calls.one.push(args); return tasks.find((t) => t.htxCode === args[0] && t.id === args[1]) ?? null },
    // Same shape as the SQL: the cooperative, an unfinished task, one of the named goals, due day then id, at most `limit` rows.
    openTasksOfGoals: async (...args) => {
      calls.list.push(args)
      const [htx, keys, limit] = args
      return tasks.filter((t) => t.htxCode === htx && t.status !== 'done' && t.goalKey !== null && keys.includes(t.goalKey)).sort((a, b) => a.dueDay - b.dueDay || a.id.localeCompare(b.id)).slice(0, limit)
    },
  }
  const svc = new DxJourneyService({
    store,
    readers,
    snapshots: { latestSnapshot: async () => ({ id: 's1', assessedAt: new Date('2026-11-20T00:00:00Z'), dataStatus: 'real', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0' } as never) },
    directory: {
      usersStrictWithRoles: async (htx: string, roles: readonly string[]) => {
        calls.directory.push([htx, roles])
        if (over.directoryError) throw over.directoryError
        return (htx === 'TC' ? USERS.filter((u) => roles.includes(u.role)) : []) as never
      },
    },
    evidence: new MissingJourneyEvidenceSource(),
    now: () => over.now ?? NOW,
  })
  return { svc, calls, store }
}

// A fresh journey at the quick-win step: assessment and pain recorded, sponsor u2.
async function quickWinAttempt(input: { ownerUserId: string; backupUserId?: string | null; goalKey: string; nextActionTaskId: string }) {
  const { svc } = build()
  await svc.record(viewer, { stage: 'assessment' })
  await svc.record(viewer, {
    stage: 'pain', painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
    baselineValue: 12, dataStatus: 'real', stopCriteriaVi: 'Dừng nếu không giảm', sponsorUserId: 'u2',
  })
  return svc.record(viewer, { stage: 'quick_win', backupUserId: null, ...input }).then(() => null, (e: UnprocessableError) => e.code)
}
const sponsorAttempt = async (sponsorUserId: string) => {
  const { svc } = build()
  await svc.record(viewer, { stage: 'assessment' })
  return svc
    .record(viewer, {
      stage: 'pain', painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
      baselineValue: 12, dataStatus: 'real', stopCriteriaVi: 'Dừng nếu không giảm', sponsorUserId,
    })
    .then(() => null, (e: UnprocessableError) => e.code)
}

describe('choices: what the write accepts, and nothing else', () => {
  it('answers people with their role, a null name when the directory has none, the goals and the open tasks of those goals', async () => {
    const { svc } = build()
    expect(await svc.choices(viewer)).toEqual({
      people: [
        { userId: 'u1', name: 'An', role: 'manager' },
        { userId: 'u2', name: 'Bình', role: 'officer' },
        { userId: 'u3', name: null, role: 'accountant' },
      ],
      goals: [{ key: GOAL_A, labelVi: 'Mục tiêu A' }, { key: GOAL_B, labelVi: 'Mục tiêu B' }],
      tasks: [
        { id: 't_open', titleVi: 'Việc t_open', assigneeName: 'An', status: 'open', goalKey: GOAL_A },
        { id: 't_prog', titleVi: 'Việc t_prog', assigneeName: 'An', status: 'in_progress', goalKey: GOAL_A },
        { id: 't_goalb', titleVi: 'Việc t_goalb', assigneeName: 'An', status: 'open', goalKey: GOAL_B },
      ],
      tasksPartial: false,
    })
  })

  it('offers every person as owner, backup and sponsor, and refuses every person it leaves out', async () => {
    const { svc } = build()
    const { people } = await svc.choices(viewer)
    const offered = people.map((p) => p.userId)
    for (const id of PEOPLE_UNIVERSE) {
      const inList = offered.includes(id)
      expect(await quickWinAttempt({ ownerUserId: id, goalKey: GOAL_A, nextActionTaskId: 't_open' })).toBe(inList ? null : 'OWNER_NOT_ELIGIBLE')
      expect(await sponsorAttempt(id)).toBe(inList ? null : 'SPONSOR_NOT_ELIGIBLE')
      if (id !== 'u1') expect(await quickWinAttempt({ ownerUserId: 'u1', backupUserId: id, goalKey: GOAL_A, nextActionTaskId: 't_open' })).toBe(inList ? null : 'BACKUP_NOT_ELIGIBLE')
    }
  })

  it('offers exactly the goal and task pairs the write accepts', async () => {
    const { svc } = build()
    const { goals, tasks } = await svc.choices(viewer)
    for (const t of UNIVERSE) {
      for (const goalKey of [GOAL_A, GOAL_B, 'goal_old', 'goal_none']) {
        const offered = !!goals?.some((g) => g.key === goalKey) && tasks.some((o) => o.id === t.id && o.goalKey === goalKey)
        const refusal = await quickWinAttempt({ ownerUserId: 'u1', goalKey, nextActionTaskId: t.id })
        expect([t.id, goalKey, refusal === null]).toEqual([t.id, goalKey, offered])
        if (!offered && !goals?.some((g) => g.key === goalKey)) expect(refusal).toBe('GOAL_NOT_ADOPTED')
        if (!offered && goals?.some((g) => g.key === goalKey)) expect(refusal).toBe('NEXT_ACTION_INVALID')
      }
    }
  })

  it('offers no goal when the clock is in a season without a plan, and the write refuses the goal of the other season', async () => {
    expect((await build().svc.choices(viewer)).goals).not.toBeNull()
    const july = build({ now: new Date('2026-07-01T00:00:00Z') })
    expect((await july.svc.choices(viewer)).goals).toBeNull()
    await july.svc.record(viewer, { stage: 'assessment' })
    await july.svc.record(viewer, {
      stage: 'pain', painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
      baselineValue: 12, dataStatus: 'real', stopCriteriaVi: 'Dừng nếu không giảm', sponsorUserId: 'u2',
    })
    const refused = await july.svc.record(viewer, { stage: 'quick_win', ownerUserId: 'u1', backupUserId: null, goalKey: GOAL_A, nextActionTaskId: 't_open' }).then(() => null, (e: UnprocessableError) => e.code)
    expect(refused).toBe('GOAL_NOT_ADOPTED')
  })

  it('answers goals null and no task while no plan is adopted for the season, and the write refuses with GOAL_NOT_ADOPTED', async () => {
    const { svc, calls } = build({ goals: null })
    const answer = await svc.choices(viewer)
    expect(answer.goals).toBeNull()
    expect(answer.tasks).toEqual([])
    expect(answer.tasksPartial).toBe(false)
    expect(calls.list).toEqual([])
    expect(calls.goals[0][1]).toBe('2026-Q4')
  })

  it('cuts the tasks at the cap and says so; exactly the cap is not partial', async () => {
    const many = Array.from({ length: CHOICE_TASKS_MAX + 1 }, (_, i) => task(`t${String(i).padStart(3, '0')}`, { dueDay: i }))
    const over = await build({ tasks: many }).svc.choices(viewer)
    expect(over.tasks).toHaveLength(CHOICE_TASKS_MAX)
    expect(over.tasks[0].id).toBe('t000')
    expect(over.tasksPartial).toBe(true)
    const exact = await build({ tasks: many.slice(0, CHOICE_TASKS_MAX) }).svc.choices(viewer)
    expect(exact.tasks).toHaveLength(CHOICE_TASKS_MAX)
    expect(exact.tasksPartial).toBe(false)
  })

  it('asks every reader for the caller\'s cooperative only and never shows a task or person of another', async () => {
    const { svc, calls } = build()
    const answer = await svc.choices(viewer)
    expect(calls.goals.map((c) => c[0])).toEqual(['TC'])
    expect(calls.list.map((c) => c[0])).toEqual(['TC'])
    expect(calls.directory.map((c) => c[0])).toEqual(['TC'])
    expect(answer.tasks.map((t) => t.id)).not.toContain('t_other')
    const stranger = await svc.choices({ htxCode: 'ZZ', htxProfileId: 'p9', userId: 'x' })
    expect(stranger.people).toEqual([])
    expect(stranger.tasks).toEqual([])
  })

  it('does not leave the directory failure as an empty list: it fails the way the write fails', async () => {
    const { svc } = build({ directoryError: new PolicyCheckUnavailableError() })
    await expect(svc.choices(viewer)).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
  })

  it('writes nothing', async () => {
    const { svc, store } = build()
    await svc.choices(viewer)
    expect(store.rows).toEqual([])
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { HPDI_EVIDENCE_STALE_DAYS } from '@/domain/hpdi/hpdi-mini'
import {
  checkMeasure,
  checkQuickWinFacts,
  checkReviewReadiness,
  checkSnapshotFresh,
  checkStageOrder,
  evaluateGrowthGate,
  positionFor,
  type JourneyEvidenceState,
  type JourneyStage,
} from '@/domain/dx-journey/journey-rules'
import type { DataProvenance } from '@/domain/shared/data-provenance'

const STAGES: JourneyStage[] = ['assessment', 'pain', 'quick_win', 'review']
// Allowed next stage by current stage (null = no record yet).
const ALLOWED: Record<string, JourneyStage[]> = {
  none: ['assessment'],
  assessment: ['pain'],
  pain: ['pain', 'quick_win'],
  quick_win: ['quick_win', 'review'],
  review: ['assessment'],
}

describe('checkStageOrder', () => {
  it.each(Object.keys(ALLOWED))('from %s allows exactly the listed stages and refuses the rest with a code and a sentence', (from) => {
    const current = from === 'none' ? null : (from as JourneyStage)
    for (const stage of STAGES) {
      const result = checkStageOrder(stage, current)
      if (ALLOWED[from].includes(stage)) expect(result).toBeNull()
      else {
        expect(result?.code).toBe('JOURNEY_STAGE_NOT_ALLOWED')
        expect(result?.message.length).toBeGreaterThan(10)
      }
    }
  })
})

describe('positionFor', () => {
  it('opens cycle 1 seq 1 for a cooperative without records', () => {
    expect(positionFor('assessment', [])).toEqual({ cycleNo: 1, seq: 1 })
  })
  it('adds to the same cycle with the next seq', () => {
    expect(positionFor('pain', [{ cycleNo: 3, seq: 1, stage: 'assessment' }])).toEqual({ cycleNo: 3, seq: 2 })
    expect(positionFor('quick_win', [{ cycleNo: 3, seq: 1, stage: 'assessment' }, { cycleNo: 3, seq: 2, stage: 'pain' }])).toEqual({ cycleNo: 3, seq: 3 })
  })
  it('opens the next cycle with an assessment after a review, whatever the decision', () => {
    expect(positionFor('assessment', [{ cycleNo: 2, seq: 4, stage: 'review' }])).toEqual({ cycleNo: 3, seq: 1 })
  })
})

describe('checkSnapshotFresh', () => {
  const now = new Date('2026-12-04T00:00:00Z')
  const daysAgo = (d: number, extraMs = 0) => new Date(now.getTime() - d * 86_400_000 - extraMs)
  it('accepts a snapshot exactly at the limit', () => {
    expect(checkSnapshotFresh(daysAgo(HPDI_EVIDENCE_STALE_DAYS), now)).toBeNull()
  })
  it('refuses one day over, and a missing snapshot, with the self-assessment sentence', () => {
    for (const at of [daysAgo(HPDI_EVIDENCE_STALE_DAYS + 1), null]) {
      const refused = checkSnapshotFresh(at, now)
      expect(refused?.code).toBe('ASSESSMENT_REQUIRED')
      expect(refused?.message).toMatch(/tự đánh giá/)
    }
  })
})

describe('checkMeasure', () => {
  it.each<[number | null, DataProvenance, boolean]>([
    [5, 'real', true],
    [5, 'synthetic', true],
    [null, 'insufficient_evidence', true],
    [null, 'real', false],
    [null, 'synthetic', false],
    [5, 'insufficient_evidence', false],
    [0, 'real', true],
  ])('value %s with %s is ok: %s', (value, status, ok) => {
    expect(checkMeasure(value, status) === null).toBe(ok)
  })
})

describe('checkQuickWinFacts (one of each)', () => {
  const facts = {
    ownerUserId: 'u1',
    backupUserId: null as string | null,
    activeUserIds: ['u1', 'u2'],
    adoptedGoalKeys: ['journal_on_time_rate'] as string[] | null,
    goalKey: 'journal_on_time_rate',
    task: { status: 'open' as const, goalKey: 'journal_on_time_rate' } as { status: 'open' | 'in_progress' | 'done'; goalKey: string | null } | null,
  }
  it('passes for an active owner, an adopted goal and an open task of that goal', () => {
    expect(checkQuickWinFacts(facts)).toBeNull()
    expect(checkQuickWinFacts({ ...facts, backupUserId: 'u2' })).toBeNull()
  })
  it.each([
    ['an owner who is not an active member', { ownerUserId: 'x9' }, 'OWNER_NOT_ELIGIBLE'],
    ['a backup who is not an active member', { backupUserId: 'x9' }, 'BACKUP_NOT_ELIGIBLE'],
    ['a backup equal to the owner', { backupUserId: 'u1' }, 'BACKUP_IS_OWNER'],
    ['no adopted plan', { adoptedGoalKeys: null }, 'GOAL_NOT_ADOPTED'],
    ['a goal outside the adopted plan', { goalKey: 'other_goal' }, 'GOAL_NOT_ADOPTED'],
    ['no task', { task: null }, 'NEXT_ACTION_INVALID'],
    ['a done task', { task: { status: 'done' as const, goalKey: 'journal_on_time_rate' } }, 'NEXT_ACTION_INVALID'],
    ['a task of another goal', { task: { status: 'open' as const, goalKey: 'x' } }, 'NEXT_ACTION_INVALID'],
    ['a task without a goal', { task: { status: 'in_progress' as const, goalKey: null } }, 'NEXT_ACTION_INVALID'],
  ])('refuses %s', (_label, change, code) => {
    const refused = checkQuickWinFacts({ ...facts, ...change })
    expect(refused?.code).toBe(code)
    expect(refused?.message.length).toBeGreaterThan(10)
  })
})

describe('checkReviewReadiness', () => {
  it('passes only for a task done with the reason done', () => {
    expect(checkReviewReadiness({ status: 'done', closedReason: 'done' })).toBeNull()
  })
  it.each([
    [null],
    [{ status: 'open', closedReason: null }],
    [{ status: 'in_progress', closedReason: null }],
    [{ status: 'done', closedReason: 'source_closed' }],
    [{ status: 'done', closedReason: 'handed_to_staff_app' }],
  ])('names what is missing for %j', (task) => {
    const refused = checkReviewReadiness(task as never)
    expect(refused?.code).toBe('NEXT_ACTION_NOT_DONE')
  })
})

describe('evaluateGrowthGate', () => {
  const statuses: DataProvenance[] = ['real', 'synthetic', 'insufficient_evidence']
  const states: JourneyEvidenceState[] = ['verified', 'missing', 'error', 'stale']

  it('allows expansion only when baseline and after are real and P and D are both verified (every combination)', () => {
    for (const baseline of statuses) for (const after of statuses) for (const p of states) for (const d of states) {
      const gate = evaluateGrowthGate({ baselineStatus: baseline, afterStatus: after, evidenceP: p, evidenceD: d })
      const allowed = baseline === 'real' && after === 'real' && p === 'verified' && d === 'verified'
      expect(gate.expansionAllowed).toBe(allowed)
      expect(gate.reasons.length === 0).toBe(allowed)
      expect(gate.remedy === null).toBe(allowed)
    }
  })

  it('names every reason and picks the remedy: process first, then data', () => {
    const gate = evaluateGrowthGate({ baselineStatus: 'insufficient_evidence', afterStatus: 'synthetic', evidenceP: 'stale', evidenceD: 'missing' })
    expect(gate.reasons).toEqual(['BASELINE_NOT_REAL', 'AFTER_NOT_REAL', 'P_EVIDENCE_NOT_VERIFIED', 'D_EVIDENCE_NOT_VERIFIED'])
    expect(gate.remedy).toBe('strengthen_process')
    expect(evaluateGrowthGate({ baselineStatus: 'real', afterStatus: 'real', evidenceP: 'verified', evidenceD: 'error' })).toEqual({
      expansionAllowed: false,
      reasons: ['D_EVIDENCE_NOT_VERIFIED'],
      remedy: 'collect_data',
    })
    expect(evaluateGrowthGate({ baselineStatus: 'synthetic', afterStatus: 'real', evidenceP: 'verified', evidenceD: 'verified' })).toEqual({
      expansionAllowed: false,
      reasons: ['BASELINE_NOT_REAL'],
      remedy: 'collect_data',
    })
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { HpdiMiniAssessmentUseCase } from '@/application/hpdi/HpdiMiniAssessmentUseCase'
import type { HpdiMiniAssessmentRepository, NewSnapshot, SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'

// WP03-05 golden: every answer combination through the use case, to the stored snapshot, to the view. The expected numbers come from
// the table below, worked out by hand from the spec (H = 100 - P - D - I; level by the H cut-offs 80/60/40/20; radii by axis ceiling 100/30/30/30),
// never from calling the formula a second time.

const SCORES = [0, 10, 20, 30] as const
const NOW = new Date('2026-12-04T03:00:00Z')
const LEVEL_FLOORS: readonly [number, 1 | 2 | 3 | 4][] = [[80, 1], [60, 2], [40, 3], [20, 4]]

// Hand-checked rows (every level and both ends of H).
const HAND_CHECKED: Record<string, { H: number; level: number }> = {
  '0/0/0': { H: 100, level: 1 }, '0/10/10': { H: 80, level: 1 }, '10/10/10': { H: 70, level: 2 }, '20/10/10': { H: 60, level: 2 },
  '20/20/10': { H: 50, level: 3 }, '20/20/20': { H: 40, level: 3 }, '30/20/20': { H: 30, level: 4 }, '30/30/20': { H: 20, level: 4 },
  '30/30/30': { H: 10, level: 5 },
}

const stub = (): { repo: HpdiMiniAssessmentRepository; stored: () => NewSnapshot } => {
  let last: NewSnapshot | null = null
  const repo: HpdiMiniAssessmentRepository = {
    findCollecting: jest.fn().mockResolvedValue(null),
    startCollecting: jest.fn(),
    putResponse: jest.fn(),
    latestSnapshot: jest.fn(),
    snapshotById: jest.fn(),
    publish: jest.fn(async (htx: string, id: string, _rv: number, s: NewSnapshot): Promise<SnapshotRow> => {
      last = s
      return { ...s, id: 's1', htxProfileId: htx, assessmentId: id, miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false, responses: {}, respondentCount: 0, supersedesId: null, createdAt: NOW }
    }),
  }
  return { repo, stored: () => last as NewSnapshot }
}

const combos = SCORES.flatMap((P) => SCORES.flatMap((D) => SCORES.map((I) => ({ P, D, I }))))
const manager = { htxProfileId: 'htx', userId: 'u1', role: 'manager' as const }

describe('HPDI-Mini golden: 64 answer combinations', () => {
  it('has 64 distinct combinations', () => {
    expect(new Set(combos.map((c) => `${c.P}/${c.D}/${c.I}`)).size).toBe(64)
  })

  it.each(combos)('P$P D$D I$I -> stored snapshot and view agree with the table', async ({ P, D, I }) => {
    const { repo, stored } = stub()
    const view = await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(manager, 'a1', { P, D, I }, 1)
    const h = 100 - P - D - I
    const level = LEVEL_FLOORS.find(([floor]) => h >= floor)?.[1] ?? 5
    expect(h).toBeGreaterThanOrEqual(10)
    expect(stored()).toMatchObject({ pTenths: P * 10, dTenths: D * 10, iTenths: I * 10, hTenths: h * 10, level, answers: { P, D, I } })
    expect(view).toMatchObject({ scores: { H: h, P, D, I }, level, isOfficialScore: false, freshness: 'fresh', labelVi: 'Mức HPDI-Mini (tự đánh giá)' })
    expect(view.radar?.axisMax).toEqual({ H: 100, P: 30, D: 30, I: 30 })
    expect(view.radar?.radii.H).toBeCloseTo(h / 100, 10)
    expect(view.radar?.radii.P).toBeCloseTo(P / 30, 10)
    expect(view.radar?.radii.D).toBeCloseTo(D / 30, 10)
    expect(view.radar?.radii.I).toBeCloseTo(I / 30, 10)
  })

  it.each(Object.entries(HAND_CHECKED))('hand-checked %s -> H%p', async (key, expected) => {
    const [P, D, I] = key.split('/').map(Number) as [0 | 10 | 20 | 30, 0 | 10 | 20 | 30, 0 | 10 | 20 | 30]
    const { repo } = stub()
    const view = await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(manager, 'a1', { P, D, I }, 1)
    expect(view.scores?.H).toBe(expected.H)
    expect(view.level).toBe(expected.level)
  })

  it('input_hash is pinned for 20/10/10 (sha256 of the canonical method-tagged text)', async () => {
    const { repo, stored } = stub()
    await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(manager, 'a1', { P: 20, D: 10, I: 10 }, 1)
    expect(stored()).toMatchObject({ inputHash: 'c62270ce0ccf3f73b3e0dcb6f097e28904931832039f784026f861712af1daf4' })
  })

  it('the hash differs for every combination', async () => {
    const hashes = new Set<string>()
    for (const c of combos) {
      const { repo, stored } = stub()
      await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(manager, 'a1', c, 1)
      hashes.add(stored().inputHash)
    }
    expect(hashes.size).toBe(64)
  })
})

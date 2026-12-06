// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  AGRI_QD1567_SOLUTIONS,
  Q2_FOUNDATION_ITEMS,
  Q3_AWARENESS_ITEMS,
} from '@/domain/dti/agri-qd1567-catalog'
import {
  SHOWCASE_ARCHETYPES,
  classifyHpdiMorphology,
  computeReferenceDtiTopsis,
  evaluateDependencyGraph,
  evaluateDtiHpdiShowcase,
  formatShowcaseCsv,
  topsisTierFromScore,
} from '@/domain/dti/dti-topsis-hpdi-engine'

describe('QĐ 1567 Agriculture catalog completeness (WP03-02)', () => {
  it('contains all 28 AGRI-7.2 solutions with exact Appendix III weights and axis totals', () => {
    expect(AGRI_QD1567_SOLUTIONS).toHaveLength(28)
    expect(Q2_FOUNDATION_ITEMS).toHaveLength(6)
    expect(Q3_AWARENESS_ITEMS).toHaveLength(4)

    const independent = AGRI_QD1567_SOLUTIONS.filter((s) => s.dependsOn.length === 0)
    const dependent = AGRI_QD1567_SOLUTIONS.filter((s) => s.dependsOn.length > 0)
    expect(independent).toHaveLength(15)
    expect(dependent).toHaveLength(13)

    const weightOf = (dependsOn: readonly string[]) => (dependsOn.length === 0 ? 1 : 0.5)
    const sectorMax = AGRI_QD1567_SOLUTIONS.reduce((sum, s) => sum + weightOf(s.dependsOn), 0)
    const pMax = AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'P').reduce((sum, s) => sum + weightOf(s.dependsOn), 0)
    const dMax = AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'D').reduce((sum, s) => sum + weightOf(s.dependsOn), 0)
    const iMax = AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'I').reduce((sum, s) => sum + weightOf(s.dependsOn), 0)
    const unassigned = AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === null)

    expect(sectorMax).toBeCloseTo(21.5, 6)
    expect(AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'P')).toHaveLength(17)
    expect(pMax).toBeCloseTo(14.0, 6)
    expect(AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'D')).toHaveLength(4)
    expect(dMax).toBeCloseTo(3.5, 6)
    expect(AGRI_QD1567_SOLUTIONS.filter((s) => s.proposedAxis === 'I')).toHaveLength(6)
    expect(iMax).toBeCloseTo(3.0, 6)
    expect(unassigned.map((s) => s.id)).toEqual(['AGRI-7.2-17'])
  })
})

describe('Appendix III dependency graph validation', () => {
  it('flags missing ancestor chain when selecting AGRI-7.2-28 alone and enforces B0 vs A weighting', () => {
    const report = evaluateDependencyGraph(['AGRI-7.2-28'])
    expect(report.brokenLinks).toEqual([
      {
        solutionId: 'AGRI-7.2-28',
        missingParentId: 'AGRI-7.2-24',
        missingAncestors: ['AGRI-7.2-24', 'AGRI-7.2-20', 'AGRI-7.2-10', 'AGRI-7.2-08'],
      },
    ])

    const strict = evaluateDtiHpdiShowcase({
      ...SHOWCASE_ARCHETYPES.starter_paper_coop.input,
      q2: { 'Q2.1': 0, 'Q2.2': 0, 'Q2.3': 0, 'Q2.4': 0, 'Q2.5': 0, 'Q2.6': 0 },
      q3: { 'Q3.1': 0, 'Q3.2': 0, 'Q3.3': 0, 'Q3.4': 0 },
      selectedSolutions: ['AGRI-7.2-28'],
      dependencyMode: 'strict_prerequisite',
      supp: { P: null, D: '0', I: '0' },
    })
    expect(strict.dti.sectorAchieved).toBe(0)

    const staticMode = evaluateDtiHpdiShowcase({
      ...SHOWCASE_ARCHETYPES.starter_paper_coop.input,
      q2: { 'Q2.1': 0, 'Q2.2': 0, 'Q2.3': 0, 'Q2.4': 0, 'Q2.5': 0, 'Q2.6': 0 },
      q3: { 'Q3.1': 0, 'Q3.2': 0, 'Q3.3': 0, 'Q3.4': 0 },
      selectedSolutions: ['AGRI-7.2-28'],
      dependencyMode: 'static_catalog',
      supp: { P: null, D: '0', I: '0' },
    })
    expect(staticMode.dti.sectorAchieved).toBeCloseTo(0.5, 6)
  })
})

describe('Reference TOPSIS DTI (0-100)', () => {
  it('scores all-zero as 0.0 (Tier 1) and all-max as 100.0 (Tier 5), increasing monotonically', () => {
    const zeroResult = evaluateDtiHpdiShowcase({
      q2: { 'Q2.1': 0, 'Q2.2': 0, 'Q2.3': 0, 'Q2.4': 0, 'Q2.5': 0, 'Q2.6': 0 },
      q3: { 'Q3.1': 0, 'Q3.2': 0, 'Q3.3': 0, 'Q3.4': 0 },
      selectedSolutions: [],
      dependencyMode: 'strict_prerequisite',
      supp: { P: null, D: '0', I: '0' },
    })
    expect(zeroResult.dti.topsisScore).toBe(0)
    expect(zeroResult.dti.tier).toBe(1)
    expect(zeroResult.dti.tierLabelVi).toBe('Khởi động')

    const maxResult = evaluateDtiHpdiShowcase(SHOWCASE_ARCHETYPES.elite_diamond_dxos.input)
    expect(maxResult.dti.topsisScore).toBe(100)
    expect(maxResult.dti.tier).toBe(5)
    expect(maxResult.dti.tierLabelVi).toBe('Tinh anh')

    const mid = computeReferenceDtiTopsis({
      q2: { 'Q2.1': 1, 'Q2.2': 2, 'Q2.3': 1, 'Q2.4': 2, 'Q2.5': 2, 'Q2.6': 2 },
      q3: { 'Q3.1': 2, 'Q3.2': 2, 'Q3.3': 2, 'Q3.4': 2 },
      selectedSolutions: ['AGRI-7.2-04', 'AGRI-7.2-08'],
      dependencyMode: 'strict_prerequisite',
    })
    const midPlusOne = computeReferenceDtiTopsis({
      q2: { 'Q2.1': 1, 'Q2.2': 2, 'Q2.3': 1, 'Q2.4': 2, 'Q2.5': 2, 'Q2.6': 2 },
      q3: { 'Q3.1': 2, 'Q3.2': 2, 'Q3.3': 2, 'Q3.4': 2 },
      selectedSolutions: ['AGRI-7.2-04', 'AGRI-7.2-08', 'AGRI-7.2-10'],
      dependencyMode: 'strict_prerequisite',
    })
    expect(midPlusOne.topsisScore).toBeGreaterThan(mid.topsisScore)
  })

  it('maps QĐ 1567 5-tier score boundaries deterministically', () => {
    expect(topsisTierFromScore(0).tier).toBe(1)
    expect(topsisTierFromScore(9.9).tier).toBe(1)
    expect(topsisTierFromScore(10).tier).toBe(2)
    expect(topsisTierFromScore(29.9).tier).toBe(2)
    expect(topsisTierFromScore(30).tier).toBe(3)
    expect(topsisTierFromScore(69.9).tier).toBe(3)
    expect(topsisTierFromScore(70).tier).toBe(4)
    expect(topsisTierFromScore(89.9).tier).toBe(4)
    expect(topsisTierFromScore(90).tier).toBe(5)
    expect(topsisTierFromScore(100).tier).toBe(5)
  })
})

describe('HPDI Full exact bridge, morphology & honest Vitality separation', () => {
  it('bridges zero equipment using dti_zero to H=100, and full equipment with Supp=1 to H=10/P=30/D=30/I=30', () => {
    const zero = evaluateDtiHpdiShowcase({
      q2: { 'Q2.1': 0, 'Q2.2': 0, 'Q2.3': 0, 'Q2.4': 0, 'Q2.5': 0, 'Q2.6': 0 },
      q3: { 'Q3.1': 0, 'Q3.2': 0, 'Q3.3': 0, 'Q3.4': 0 },
      selectedSolutions: [],
      dependencyMode: 'strict_prerequisite',
      supp: { P: null, D: '0', I: '0' },
    })
    expect(zero.hpdiFull).toEqual(expect.objectContaining({ H: 100, P: 0, D: 0, I: 0 }))

    const elite = evaluateDtiHpdiShowcase(SHOWCASE_ARCHETYPES.elite_diamond_dxos.input)
    expect(elite.hpdiFull).toEqual(expect.objectContaining({ H: 10, P: 30, D: 30, I: 30 }))
    expect(elite.morphology.code).toBe('diamond_integrated')
  })

  it('detects "tech_illusion" when DTI is high (>= 45) but Supp is low keeping H >= 70', () => {
    const trap = evaluateDtiHpdiShowcase(SHOWCASE_ARCHETYPES.tech_illusion_trap.input)
    expect(trap.dti.topsisScore).toBeGreaterThanOrEqual(45)
    expect(trap.hpdiFull.H).toBeGreaterThanOrEqual(70)
    expect(trap.morphology.code).toBe('tech_illusion')
    expect(trap.morphology.labelVi).toContain('Ảo giác công nghệ')
    expect(classifyHpdiMorphology(trap.dti.topsisScore, { H: 78, P: 12, D: 6, I: 4 }).code).toBe('tech_illusion')
  })

  it('preserves H + P + D + I = 100.0 (exact 1000 tenths) and honest Vitality no_data across archetypes', () => {
    for (const archetype of Object.values(SHOWCASE_ARCHETYPES)) {
      const evaluated = evaluateDtiHpdiShowcase(archetype.input, archetype.vitality)
      const { H, P, D, I } = evaluated.hpdiFull.tenths
      expect(H + P + D + I).toBe(BigInt(1000))
      expect(evaluated.hpdiFull.H + evaluated.hpdiFull.P + evaluated.hpdiFull.D + evaluated.hpdiFull.I).toBeCloseTo(100, 1)
    }

    const starter = SHOWCASE_ARCHETYPES.starter_paper_coop
    const missingPillars = starter.vitality.pillars.filter((p) => p.status === 'no_data')
    expect(missingPillars.length).toBeGreaterThan(0)
    for (const pillar of missingPillars) {
      expect(pillar.score).toBeNull()
    }
    expect(starter.vitality.coverageCount).toBe(2)

    const csv = formatShowcaseCsv('tan_cuong_transition', evaluateDtiHpdiShowcase(SHOWCASE_ARCHETYPES.tan_cuong_transition.input, SHOWCASE_ARCHETYPES.tan_cuong_transition.vitality))
    expect(csv).toContain('dti-qd1567-agri-ref@1.0')
    expect(csv).toContain('hpdi-formula@1.0.0')
  })
})

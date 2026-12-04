/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  HPDI_EVIDENCE_STALE_DAYS,
  HPDI_FORMULA_VERSION,
  HPDI_MINI_SELF_ASSESSMENT_LABEL_VI,
  HPDI_MINI_VERSION,
  HPDI_RADAR_AXIS_MAX,
  computeAxisRawShare,
  computeHpdiFormula,
  computeHpdiMini,
  evaluateAxisCoverage,
  evaluateEvidenceFreshness,
  formatTenths,
  type AxisFormulaInput,
} from '@/domain/hpdi/hpdi-mini'

function verifiedAxes(
  p: [string | number, string | number, string | number | null] = [100, 100, '0.33'],
  d: [string | number, string | number, string | number | null] = [0, 100, '0'],
  i: [string | number, string | number, string | number | null] = [0, 100, '0'],
): Record<'P' | 'D' | 'I', AxisFormulaInput> {
  return {
    P: { achieved: p[0], max: p[1], supp: p[2], status: 'verified' },
    D: { achieved: d[0], max: d[1], supp: d[2], status: 'verified' },
    I: { achieved: i[0], max: i[1], supp: i[2], status: 'verified' },
  }
}

describe('hpdi-formula@1.0.0 golden vectors (WP03-02)', () => {
  test.each([
    ['GC01 HP01 P max supp .33', verifiedAxes([100, 100, '.33'], [0, 100, 0], [0, 100, 0]), [90.1, 9.9, 0.0, 0.0]],
    ['GC02 HP02 all max', verifiedAxes([100, 100, 1], [100, 100, 1], [100, 100, 1]), [10.0, 30.0, 30.0, 30.0]],
    ['GC03 HP06 rounding', verifiedAxes([1, 3, '.66'], [1, 7, '.5'], [1, 9, '.33']), [90.2, 6.6, 2.1, 1.1]],
    ['GC04 all achieved 0 (P supp null)', verifiedAxes([0, 100, null], [0, 100, 0], [0, 100, 0]), [100.0, 0.0, 0.0, 0.0]],
    ['GC05 tie 0.25 half-up', verifiedAxes([0, 100, '.33'], [1, 60, '.5'], [0, 100, 0]), [99.7, 0.0, 0.3, 0.0]],
    ['GC06 tie 1.25 half-up', verifiedAxes([0, 100, '.33'], [1, 12, '.5'], [0, 100, 0]), [98.7, 0.0, 1.3, 0.0]],
    ['GC07 D supp .5 max', verifiedAxes([0, 100, '.33'], [100, 100, '.5'], [0, 100, 0]), [85.0, 0.0, 15.0, 0.0]],
    ['GC08 exact tie 0.55 (multiply first)', verifiedAxes([1, 18, '.33'], [0, 100, 0], [0, 100, 0]), [99.4, 0.6, 0.0, 0.0]],
    ['GC09 exact tie 1.35 (BigInt vs float)', verifiedAxes([3, 22, '.33'], [0, 100, 0], [0, 100, 0]), [98.6, 1.4, 0.0, 0.0]],
    ['GC16 H derived from rounded axes (P raw 1.65 -> 1.7)', verifiedAxes([1, 6, '.33'], [0, 100, 0], [0, 100, 0]), [98.3, 1.7, 0.0, 0.0]],
    ['GC60 profile 16 max', verifiedAxes([27, 27, 1], ['13/2', '13/2', 1], [4, 4, 1]), [10.0, 30.0, 30.0, 30.0]],
    ['GC62 profile 16 chain (I raw 4.95 -> 5.0)', verifiedAxes([11, 27, '.66'], [4, '13/2', '.5'], [2, 4, '.33']), [77.7, 8.1, 9.2, 5.0]],
    ['GC63 profile 16 only #28 reading A', verifiedAxes([0, 27, null], [0, '13/2', 0], ['1/2', 4, '.33']), [98.8, 0.0, 0.0, 1.2]],
    ['GC64 profile 16 N/A #28', verifiedAxes([0, 27, null], [0, '13/2', 0], ['3/2', '7/2', '.33']), [95.8, 0.0, 0.0, 4.2]],
  ])('%s', (_name, axes, [expH, expP, expD, expI]) => {
    const result = computeHpdiFormula(axes)
    expect(result).not.toBeNull()
    expect([result!.H, result!.P, result!.D, result!.I]).toEqual([expH, expP, expD, expI])
    expect(
      result!.tenths.H + result!.tenths.P + result!.tenths.D + result!.tenths.I,
    ).toBe(BigInt(1000))
    expect(result!.formulaVersion).toBe(HPDI_FORMULA_VERSION)
    expect(result!.radarAxisMax).toEqual(HPDI_RADAR_AXIS_MAX)
  })

  test('GC10-GC15 & GC17 return null when evidence is incomplete or method/catalog unapproved', () => {
    for (const badStatus of ['error', 'missing', 'stale', 'not_applicable'] as const) {
      const axes = verifiedAxes()
      axes.D = { ...axes.D, status: badStatus }
      expect(computeHpdiFormula(axes)).toBeNull()
    }
    expect(computeHpdiFormula(verifiedAxes(), { formulaApproved: false, catalogApproved: true })).toBeNull()
    expect(computeHpdiFormula(verifiedAxes(), { formulaApproved: true, catalogApproved: false })).toBeNull()
    const missingD = verifiedAxes()
    expect(computeHpdiFormula({ P: missingD.P, I: missingD.I })).toBeNull()
  })

  test('GC20-GC29 reject invalid axis inputs and disallowed supp values', () => {
    expect(() => computeHpdiFormula(verifiedAxes([0, 0, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([101, 100, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([-1, 100, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([100, 100, '.5']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([0, 100, '.33'], [100, 100, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([0, 100, '.33'], [0, 100, 0], [100, 100, '.5']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([50, 100, '0']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([Number.NaN, 100, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([1, Number.POSITIVE_INFINITY, '.33']))).toThrow()
    expect(() => computeHpdiFormula(verifiedAxes([50, 100, null]))).toThrow()
    expect(() => computeAxisRawShare('P', 0, 100, '0')).toThrow()
  })

  test('GC30-GC31 radar radii divide by axis ceiling (H 100, P/D/I 30)', () => {
    const diamond = computeHpdiFormula(verifiedAxes([100, 100, 1], [100, 100, 1], [100, 100, 1]))!
    expect(diamond.radarRadii).toEqual({ H: 0.1, P: 1, D: 1, I: 1 })

    const hp01 = computeHpdiFormula(verifiedAxes([100, 100, '.33'], [0, 100, 0], [0, 100, 0]))!
    expect(hp01.radarRadii).toEqual({ H: 0.901, P: 0.33, D: 0, I: 0 })
    expect(formatTenths(hp01.tenths.H)).toBe('90.1')
  })

  test('GC50-GC55 coverage calculation handles N/A, missing, error, stale, and observed zero', () => {
    expect(evaluateAxisCoverage(['verified', 'verified', 'verified', 'verified', 'missing'])).toEqual({
      numerator: 4,
      denominator: 5,
      complete: false,
    })
    expect(evaluateAxisCoverage(['verified', 'verified', 'verified', 'verified', 'not_applicable'])).toEqual({
      numerator: 4,
      denominator: 4,
      complete: true,
    })
    expect(evaluateAxisCoverage(['verified', 'verified', 'verified', 'error', 'not_applicable'])).toEqual({
      numerator: 3,
      denominator: 4,
      complete: false,
    })
    expect(evaluateAxisCoverage(['not_applicable', 'not_applicable', 'not_applicable'])).toEqual({
      numerator: 0,
      denominator: 0,
      complete: false,
    })
    expect(evaluateAxisCoverage(['verified', 'stale'])).toEqual({
      numerator: 1,
      denominator: 2,
      complete: false,
    })
    expect(evaluateAxisCoverage(['verified'])).toEqual({
      numerator: 1,
      denominator: 1,
      complete: true,
    })
  })
})

describe('hpdi-mini@1.0.0 & evidence freshness', () => {
  const asOf = new Date('2026-12-04T00:00:00.000Z')
  const freshAt = new Date('2026-12-01T00:00:00.000Z')

  test('GC40 & GC42 & GC43 compute exact H, level, mandatory label, and non-official flag across all 64 combos', () => {
    const cases: Array<[[number, number, number], number, 1 | 2 | 3 | 4 | 5]> = [
      [[0, 0, 0], 100, 1],
      [[20, 0, 0], 80, 1],
      [[30, 0, 0], 70, 2],
      [[20, 10, 10], 60, 2],
      [[30, 10, 0], 60, 2],
      [[30, 20, 0], 50, 3],
      [[30, 30, 0], 40, 3],
      [[30, 30, 10], 30, 4],
      [[30, 30, 20], 20, 4],
      [[30, 30, 30], 10, 5],
    ]
    for (const [[P, D, I], expH, expLevel] of cases) {
      const res = computeHpdiMini({ P, D, I, recordedAt: freshAt, asOf })
      expect(res.H).toBe(expH)
      expect(res.level).toBe(expLevel)
      expect(res.H + res.P + res.D + res.I).toBe(100)
      expect(res.tenths.H + res.tenths.P + res.tenths.D + res.tenths.I).toBe(BigInt(1000))
      expect(res.isOfficialScore).toBe(false)
      expect(res.formulaVersion).toBe(HPDI_FORMULA_VERSION)
      expect(res.miniVersion).toBe(HPDI_MINI_VERSION)
      expect(res.assessmentLabelVi).toBe(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI)
      expect(res.radarAxisMax).toEqual({ H: 100, P: 30, D: 30, I: 30 })
      expect(res.dataStatus).toBe('real')
    }

    const opts = [0, 10, 20, 30] as const
    let minH = 100
    let count = 0
    for (const P of opts) {
      for (const D of opts) {
        for (const I of opts) {
          count++
          const r = computeHpdiMini({ P, D, I, recordedAt: freshAt, asOf })
          expect(r.H + r.P + r.D + r.I).toBe(100)
          expect(r.isOfficialScore).toBe(false)
          if (r.H < minH) minH = r.H
        }
      }
    }
    expect(count).toBe(64)
    expect(minH).toBe(10)
  })

  test('GC41 rejects invalid mini answers (non-step, out of range, non-integer, wrong type)', () => {
    for (const bad of [15, -10, 40, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => computeHpdiMini({ P: bad, D: 10, I: 10 })).toThrow()
    }
    expect(() => computeHpdiMini({ P: true as unknown as number, D: 10, I: 10 })).toThrow()
    expect(() => computeHpdiMini({ P: null as unknown as number, D: 10, I: 10 })).toThrow()
    expect(() => computeHpdiMini({ P: '10' as unknown as number, D: 10, I: 10 })).toThrow()
  })

  test('evaluateEvidenceFreshness & dataStatus mark missing or >90d stale evidence as insufficient_evidence', () => {
    expect(HPDI_EVIDENCE_STALE_DAYS).toBe(90)
    expect(evaluateEvidenceFreshness(null, asOf)).toBe('missing')
    expect(evaluateEvidenceFreshness(undefined, asOf)).toBe('missing')

    const exact90d = new Date(asOf.getTime() - 90 * 24 * 60 * 60 * 1000)
    expect(evaluateEvidenceFreshness(exact90d, asOf)).toBe('fresh')

    const over90d = new Date(asOf.getTime() - (90 * 24 * 60 * 60 * 1000 + 1))
    expect(evaluateEvidenceFreshness(over90d, asOf)).toBe('stale')

    const staleResult = computeHpdiMini({ P: 20, D: 10, I: 10, recordedAt: over90d, asOf })
    expect(staleResult.freshness).toBe('stale')
    expect(staleResult.dataStatus).toBe('insufficient_evidence')
    expect(staleResult.isOfficialScore).toBe(false)

    const missingResult = computeHpdiMini({ P: 0, D: 0, I: 0 })
    expect(missingResult.H).toBe(100)
    expect(missingResult.freshness).toBe('missing')
    expect(missingResult.dataStatus).toBe('insufficient_evidence')

    const syntheticResult = computeHpdiMini({
      P: 10,
      D: 10,
      I: 10,
      recordedAt: freshAt,
      asOf,
      provenance: 'synthetic',
    })
    expect(syntheticResult.dataStatus).toBe('synthetic')
    expect(syntheticResult.isOfficialScore).toBe(false)
  })
})

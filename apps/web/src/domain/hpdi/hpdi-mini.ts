// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'

export const HPDI_FORMULA_VERSION = 'hpdi-formula@1.0.0' as const
export const HPDI_MINI_VERSION = 'hpdi-mini@1.0.0' as const
export const HPDI_MINI_SELF_ASSESSMENT_LABEL_VI = 'Mức HPDI-Mini (tự đánh giá)'
export const HPDI_MINI_WARNING_VI = 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng'
export const HPDI_RADAR_AXIS_MAX = { H: 100, P: 30, D: 30, I: 30 } as const
export const HPDI_RADAR_AXIS_ORDER = ['H', 'P', 'D', 'I'] as const
export const HPDI_EVIDENCE_STALE_DAYS = 90
export const HPDI_MINI_ALLOWED_SCORES = [0, 10, 20, 30] as const

const MS_PER_DAY = 24 * 60 * 60 * 1000
const SHARE_CAP = BigInt(30)
const TOTAL_TENTHS = BigInt(1000)
const MIN_H_TENTHS = BigInt(100)
const MAX_AXIS_TENTHS = BigInt(300)

export type HpdiAxis = 'P' | 'D' | 'I'
export type HpdiSpace = 'H' | HpdiAxis
export type EvidenceItemStatus = 'verified' | 'missing' | 'error' | 'not_applicable' | 'stale'
export type EvidenceFreshness = 'fresh' | 'stale' | 'missing'
export type HpdiMiniLevel = 1 | 2 | 3 | 4 | 5
export type HpdiMiniScoreOption = (typeof HPDI_MINI_ALLOWED_SCORES)[number]

/** Exact rational number represented with BigInt to avoid IEEE-754 float drift before rounding. */
export interface Rational {
  readonly numerator: bigint
  readonly denominator: bigint
}

export interface AxisFormulaInput {
  achieved: string | number | Rational
  max: string | number | Rational
  supp: string | number | Rational | null
  status: EvidenceItemStatus
}

export interface HpdiFormulaOptions {
  formulaApproved?: boolean
  catalogApproved?: boolean
}

export interface HpdiFormulaResult {
  H: number
  P: number
  D: number
  I: number
  tenths: { H: bigint; P: bigint; D: bigint; I: bigint }
  raw: { P: Rational; D: Rational; I: Rational }
  radarAxisMax: typeof HPDI_RADAR_AXIS_MAX
  radarRadii: { H: number; P: number; D: number; I: number }
  radarRadiiExact: { H: Rational; P: Rational; D: Rational; I: Rational }
  formulaVersion: typeof HPDI_FORMULA_VERSION
  roundingPolicy: 'half_up_1dp_h_residual'
}

export interface AxisCoverageSummary {
  numerator: number
  denominator: number
  complete: boolean
}

export interface HpdiMiniInput {
  P: number
  D: number
  I: number
  recordedAt?: Date | null
  asOf?: Date
  provenance?: DataProvenance
}

export interface HpdiMiniResult {
  H: number
  P: number
  D: number
  I: number
  tenths: { H: bigint; P: bigint; D: bigint; I: bigint }
  level: HpdiMiniLevel
  formulaVersion: typeof HPDI_FORMULA_VERSION
  miniVersion: typeof HPDI_MINI_VERSION
  assessmentLabelVi: typeof HPDI_MINI_SELF_ASSESSMENT_LABEL_VI
  warningVi: typeof HPDI_MINI_WARNING_VI
  radarAxisMax: typeof HPDI_RADAR_AXIS_MAX
  radarRadii: { H: number; P: number; D: number; I: number }
  freshness: EvidenceFreshness
  dataStatus: DataProvenance
  isOfficialScore: false
}

const ALLOWED_SUPP_RATIONALS: Record<HpdiAxis, readonly Rational[]> = {
  P: [
    { numerator: BigInt(33), denominator: BigInt(100) },
    { numerator: BigInt(66), denominator: BigInt(100) },
    { numerator: BigInt(1), denominator: BigInt(1) },
  ],
  D: [
    { numerator: BigInt(0), denominator: BigInt(1) },
    { numerator: BigInt(1), denominator: BigInt(2) },
    { numerator: BigInt(1), denominator: BigInt(1) },
  ],
  I: [
    { numerator: BigInt(0), denominator: BigInt(1) },
    { numerator: BigInt(33), denominator: BigInt(100) },
    { numerator: BigInt(66), denominator: BigInt(100) },
    { numerator: BigInt(1), denominator: BigInt(1) },
  ],
}

function absBigInt(value: bigint): bigint {
  return value < BigInt(0) ? -value : value
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a)
  let y = absBigInt(b)
  while (y !== BigInt(0)) {
    const t = x % y
    x = y
    y = t
  }
  return x === BigInt(0) ? BigInt(1) : x
}

/** Creates a reduced Rational with strictly positive denominator. */
export function createRational(numerator: bigint, denominator = BigInt(1)): Rational {
  if (denominator === BigInt(0)) {
    throw new Error('Rational denominator cannot be zero')
  }
  if (numerator === BigInt(0)) {
    return { numerator: BigInt(0), denominator: BigInt(1) }
  }
  const sign = denominator < BigInt(0) ? -BigInt(1) : BigInt(1)
  const n = numerator * sign
  const d = denominator * sign
  const divisor = gcdBigInt(n, d)
  return { numerator: n / divisor, denominator: d / divisor }
}

function parseDecimalString(raw: string): Rational {
  const match = raw.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/)
  if (!match) {
    throw new Error(`Invalid rational decimal string: "${raw}"`)
  }
  const sign = match[1] === '-' ? -BigInt(1) : BigInt(1)
  const intPart = match[2] ?? ''
  const fracPart = match[3] ?? match[4] ?? ''
  const exp = match[5] ? Number.parseInt(match[5], 10) : 0
  if (!Number.isSafeInteger(exp)) {
    throw new Error(`Exponent out of range in "${raw}"`)
  }
  const digits = `${intPart}${fracPart}`
  const baseExponent = exp - fracPart.length
  const coeff = BigInt(digits) * sign
  if (coeff === BigInt(0)) {
    return { numerator: BigInt(0), denominator: BigInt(1) }
  }
  if (baseExponent >= 0) {
    return createRational(coeff * BigInt(`1${'0'.repeat(baseExponent)}`), BigInt(1))
  }
  return createRational(coeff, BigInt(`1${'0'.repeat(-baseExponent)}`))
}

/** Parses an exact integer, decimal string, fraction string ("a/b"), or Rational into a reduced Rational. */
export function parseExactRational(value: string | number | Rational): Rational {
  if (typeof value === 'object' && value !== null) {
    if (typeof value.numerator !== 'bigint' || typeof value.denominator !== 'bigint') {
      throw new Error('Invalid Rational object')
    }
    return createRational(value.numerator, value.denominator)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite numeric value: ${String(value)}`)
    }
    return parseDecimalString(value.toString())
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      throw new Error('Empty rational string')
    }
    if (trimmed.includes('/')) {
      const parts = trimmed.split('/')
      if (parts.length !== 2) {
        throw new Error(`Invalid fraction string: "${value}"`)
      }
      const left = parseDecimalString(parts[0].trim())
      const right = parseDecimalString(parts[1].trim())
      return divideRational(left, right)
    }
    return parseDecimalString(trimmed)
  }
  throw new Error('Unsupported rational input type')
}

export function addRational(a: Rational, b: Rational): Rational {
  return createRational(
    a.numerator * b.denominator + b.numerator * a.denominator,
    a.denominator * b.denominator,
  )
}

export function multiplyRational(a: Rational, b: Rational): Rational {
  return createRational(a.numerator * b.numerator, a.denominator * b.denominator)
}

export function divideRational(a: Rational, b: Rational): Rational {
  if (b.numerator === BigInt(0)) {
    throw new Error('Division by zero')
  }
  return createRational(a.numerator * b.denominator, a.denominator * b.numerator)
}

export function compareRational(a: Rational, b: Rational): -1 | 0 | 1 {
  const diff = a.numerator * b.denominator - b.numerator * a.denominator
  if (diff < BigInt(0)) return -1
  if (diff > BigInt(0)) return 1
  return 0
}

export function rationalsEqual(a: Rational, b: Rational): boolean {
  return a.numerator * b.denominator === b.numerator * a.denominator
}

/**
 * Half-up rounding to 1 decimal place in exact integer tenths:
 * floor(r * 10 + 1/2) = floor((20 * n + d) / (2 * d)) for r >= 0.
 */
export function roundHalfUpTenths(r: Rational): bigint {
  if (r.denominator <= BigInt(0) || r.numerator < BigInt(0)) {
    throw new Error('roundHalfUpTenths requires a non-negative Rational')
  }
  return (BigInt(20) * r.numerator + r.denominator) / (BigInt(2) * r.denominator)
}

export function tenthsToNumber(tenths: bigint): number {
  return Number(tenths) / 10
}

export function formatTenths(tenths: bigint): string {
  const sign = tenths < BigInt(0) ? '-' : ''
  const abs = absBigInt(tenths)
  return `${sign}${abs / BigInt(10)}.${abs % BigInt(10)}`
}

/**
 * Evaluates evidence freshness against an `asOf` reference timestamp.
 * Evidence is stale strictly when its age exceeds 90 days (`HPDI_EVIDENCE_STALE_DAYS`).
 */
export function evaluateEvidenceFreshness(
  recordedAt: Date | null | undefined,
  asOf: Date = new Date(),
): EvidenceFreshness {
  if (Number.isNaN(asOf.getTime())) {
    throw new Error('Invalid asOf date')
  }
  if (recordedAt == null || Number.isNaN(recordedAt.getTime())) {
    return 'missing'
  }
  const ageMs = asOf.getTime() - recordedAt.getTime()
  return ageMs > HPDI_EVIDENCE_STALE_DAYS * MS_PER_DAY ? 'stale' : 'fresh'
}

/**
 * Evaluates axis coverage under `hpdi-formula@1.0.0` (GC50-GC55):
 * `not_applicable` items leave the denominator; `missing`, `error`, and `stale` block completion.
 */
export function evaluateAxisCoverage(states: readonly EvidenceItemStatus[]): AxisCoverageSummary {
  const applicable = states.filter((s) => s !== 'not_applicable')
  const verified = applicable.filter((s) => s === 'verified').length
  return {
    numerator: verified,
    denominator: applicable.length,
    complete: applicable.length > 0 && verified === applicable.length,
  }
}

/**
 * Computes exact unrounded share `achieved * supp * 30 / max` (multiply first, divide last)
 * using exact BigInt rationals to eliminate division-truncation and float tie drift.
 */
export function computeAxisRawShare(
  axis: HpdiAxis,
  achieved: string | number | Rational,
  max: string | number | Rational,
  supp: string | number | Rational | null,
): Rational {
  const achievedR = parseExactRational(achieved)
  const maxR = parseExactRational(max)

  if (maxR.numerator <= BigInt(0)) {
    throw new Error('invalid_axis_input: max must be > 0')
  }
  if (achievedR.numerator < BigInt(0) || compareRational(achievedR, maxR) > 0) {
    throw new Error('invalid_axis_input: achieved must satisfy 0 <= achieved <= max')
  }

  let suppR: Rational
  if (supp === null) {
    // WP03-02 §2: P has no Supp=0 level; null is allowed only as dti_zero when achieved === 0.
    if (axis === 'P' && achievedR.numerator === BigInt(0)) {
      suppR = createRational(BigInt(0), BigInt(1))
    } else {
      throw new Error(`invalid_supp_level: supp cannot be null for axis ${axis} when achieved > 0`)
    }
  } else {
    suppR = parseExactRational(supp)
    const allowed = ALLOWED_SUPP_RATIONALS[axis]
    if (!allowed.some((candidate) => rationalsEqual(candidate, suppR))) {
      throw new Error(`invalid_supp_level: supp not allowed for axis ${axis}`)
    }
  }

  const numerator = achievedR.numerator * suppR.numerator * SHARE_CAP * maxR.denominator
  const denominator = achievedR.denominator * suppR.denominator * maxR.numerator
  return createRational(numerator, denominator)
}

/**
 * Computes the official `hpdi-formula@1.0.0` score when both formula and catalog are approved
 * and all three axes (`P`, `D`, `I`) have `verified` evidence; otherwise returns `null`.
 */
export function computeHpdiFormula(
  axes: Partial<Record<HpdiAxis, AxisFormulaInput>>,
  options: HpdiFormulaOptions = {},
): HpdiFormulaResult | null {
  const formulaApproved = options.formulaApproved ?? true
  const catalogApproved = options.catalogApproved ?? true
  if (!formulaApproved || !catalogApproved) {
    return null
  }
  if (!axes.P || !axes.D || !axes.I) {
    return null
  }
  if (axes.P.status !== 'verified' || axes.D.status !== 'verified' || axes.I.status !== 'verified') {
    return null
  }

  const rawP = computeAxisRawShare('P', axes.P.achieved, axes.P.max, axes.P.supp)
  const rawD = computeAxisRawShare('D', axes.D.achieved, axes.D.max, axes.D.supp)
  const rawI = computeAxisRawShare('I', axes.I.achieved, axes.I.max, axes.I.supp)

  const pTenths = roundHalfUpTenths(rawP)
  const dTenths = roundHalfUpTenths(rawD)
  const iTenths = roundHalfUpTenths(rawI)
  const hTenths = TOTAL_TENTHS - pTenths - dTenths - iTenths

  if (
    pTenths > MAX_AXIS_TENTHS ||
    dTenths > MAX_AXIS_TENTHS ||
    iTenths > MAX_AXIS_TENTHS ||
    hTenths < MIN_H_TENTHS ||
    hTenths + pTenths + dTenths + iTenths !== TOTAL_TENTHS
  ) {
    throw new Error('hpdi_formula_invariant_violation')
  }

  const radarRadiiExact = {
    H: createRational(hTenths, BigInt(10) * BigInt(HPDI_RADAR_AXIS_MAX.H)),
    P: createRational(pTenths, BigInt(10) * BigInt(HPDI_RADAR_AXIS_MAX.P)),
    D: createRational(dTenths, BigInt(10) * BigInt(HPDI_RADAR_AXIS_MAX.D)),
    I: createRational(iTenths, BigInt(10) * BigInt(HPDI_RADAR_AXIS_MAX.I)),
  }

  return {
    H: tenthsToNumber(hTenths),
    P: tenthsToNumber(pTenths),
    D: tenthsToNumber(dTenths),
    I: tenthsToNumber(iTenths),
    tenths: { H: hTenths, P: pTenths, D: dTenths, I: iTenths },
    raw: { P: rawP, D: rawD, I: rawI },
    radarAxisMax: HPDI_RADAR_AXIS_MAX,
    radarRadii: {
      H: Number(radarRadiiExact.H.numerator) / Number(radarRadiiExact.H.denominator),
      P: Number(radarRadiiExact.P.numerator) / Number(radarRadiiExact.P.denominator),
      D: Number(radarRadiiExact.D.numerator) / Number(radarRadiiExact.D.denominator),
      I: Number(radarRadiiExact.I.numerator) / Number(radarRadiiExact.I.denominator),
    },
    radarRadiiExact,
    formulaVersion: HPDI_FORMULA_VERSION,
    roundingPolicy: 'half_up_1dp_h_residual',
  }
}

function validateMiniAnswer(axis: HpdiAxis, value: unknown): HpdiMiniScoreOption {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    (value !== 0 && value !== 10 && value !== 20 && value !== 30)
  ) {
    throw new Error(`invalid_mini_answer: axis ${axis} must be one of 0, 10, 20, 30`)
  }
  return value
}

function miniLevelFromHTenths(hTenths: bigint): HpdiMiniLevel {
  if (hTenths >= BigInt(800)) return 1
  if (hTenths >= BigInt(600)) return 2
  if (hTenths >= BigInt(400)) return 3
  if (hTenths >= BigInt(200)) return 4
  return 5
}

/**
 * Computes the `hpdi-mini@1.0.0` self-assessment score.
 * Always marks `isOfficialScore: false` and attaches the mandatory Vietnamese self-assessment label.
 * Stale (> 90 days) or missing `recordedAt` resolves `dataStatus` to `'insufficient_evidence'`.
 */
export function computeHpdiMini(input: HpdiMiniInput): HpdiMiniResult {
  const p = validateMiniAnswer('P', input.P)
  const d = validateMiniAnswer('D', input.D)
  const i = validateMiniAnswer('I', input.I)

  const pTenths = BigInt(p) * BigInt(10)
  const dTenths = BigInt(d) * BigInt(10)
  const iTenths = BigInt(i) * BigInt(10)
  const hTenths = TOTAL_TENTHS - pTenths - dTenths - iTenths

  const freshness = evaluateEvidenceFreshness(input.recordedAt, input.asOf ?? new Date())
  const dataStatus: DataProvenance =
    freshness === 'fresh' ? (input.provenance ?? 'real') : 'insufficient_evidence'

  return {
    H: tenthsToNumber(hTenths),
    P: tenthsToNumber(pTenths),
    D: tenthsToNumber(dTenths),
    I: tenthsToNumber(iTenths),
    tenths: { H: hTenths, P: pTenths, D: dTenths, I: iTenths },
    level: miniLevelFromHTenths(hTenths),
    formulaVersion: HPDI_FORMULA_VERSION,
    miniVersion: HPDI_MINI_VERSION,
    assessmentLabelVi: HPDI_MINI_SELF_ASSESSMENT_LABEL_VI,
    warningVi: HPDI_MINI_WARNING_VI,
    radarAxisMax: HPDI_RADAR_AXIS_MAX,
    radarRadii: {
      H: Number(hTenths) / 1000,
      P: p / HPDI_RADAR_AXIS_MAX.P,
      D: d / HPDI_RADAR_AXIS_MAX.D,
      I: i / HPDI_RADAR_AXIS_MAX.I,
    },
    freshness,
    dataStatus,
    isOfficialScore: false,
  }
}

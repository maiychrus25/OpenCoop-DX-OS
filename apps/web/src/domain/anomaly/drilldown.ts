// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ValidationError } from '@/domain/errors'
import type { DataProvenance } from '@/domain/shared/data-provenance'

/**
 * Diagnostic drill-down of two pilot signals (WP18-02, design WP18-01 sections 1, 3 and 4). It states a figure, its comparison and
 * the breakdown, and never says a figure IS abnormal and never names a cause: `claim_level` is always `diagnostic_correlation_only`.
 */
export const ANOMALY_SIGNALS = ['ticket.void_rate', 'batch.out_of_band_rate'] as const
export type AnomalySignal = (typeof ANOMALY_SIGNALS)[number]

export const CLAIM_LEVEL = 'diagnostic_correlation_only' as const
export const TIME_ZONE = 'Asia/Ho_Chi_Minh' as const

/** Proposals from the design the Product Owner may change: tickets in the window, finished batches in the window. */
export const MIN_SAMPLE: Record<AnomalySignal, number> = { 'ticket.void_rate': 20, 'batch.out_of_band_rate': 5 }
export const MAX_WINDOW_DAYS = 92
/** Provisional like the minimum samples (the Product Owner may change it): a share of the change is given only when the overall rate moved by at least this many percentage points. */
export const MIN_RATE_CHANGE_POINTS = 1
/** Dimensions that name a person: their share of the change is never given, whatever the numbers. */
export const PERSON_DIMENSIONS: readonly string[] = ['created_by_id', 'master_name']
/** Dimensions that exist only on numerator rows (only a voided ticket has a reason): they have no denominator of their own, so `of`, `baseline_of` and both rates are null. Every out-of-band dimension (shift, master, grade) exists on all finished batches and is not in this list. */
export const NUMERATOR_ONLY_DIMENSIONS: readonly string[] = ['void_reason']
export const MAX_DRIVER_VALUES = 20
export const MAX_EVIDENCE_IDS = 50

/** Who may read each signal; the free-text labels (void reason, master name) go to these roles only. Each already sees that text elsewhere (officers also see void reasons in the ticket list), so no role gains a view; the drill-down gives void reasons to fewer roles than the list does. */
export const SIGNAL_ROLES: Record<AnomalySignal, readonly ('manager' | 'accountant' | 'officer')[]> = {
  'ticket.void_rate': ['manager', 'accountant'],
  'batch.out_of_band_rate': ['manager', 'officer'],
}

export const isAnomalySignal = (value: unknown): value is AnomalySignal => (ANOMALY_SIGNALS as readonly unknown[]).includes(value)

const SIGNAL_TEXT: Record<AnomalySignal, { confounders: string[]; owner_role: 'accountant' | 'officer'; action: (n: number) => string }> = {
  'ticket.void_rate': {
    confounders: ['Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn'],
    owner_role: 'accountant',
    action: (n) => `Đối chiếu ${n} phiếu hủy với sổ cân tay và xác nhận thao tác người cân`,
  },
  'batch.out_of_band_rate': {
    confounders: ['Mưa ẩm đầu vào làm tăng hao hụt tươi/khô', 'Chưa hiệu chuẩn cân mẻ'],
    owner_role: 'officer',
    action: (n) => `Kiểm tra quy trình sao và ghi chú lệch của ${n} mẻ lệch dải`,
  },
}

/** The one place that names who owns the verification of a signal. */
export const ownerRoleOf = (signal: AnomalySignal): 'accountant' | 'officer' => SIGNAL_TEXT[signal].owner_role

export type DayWindow = { from: string; to: string }
export type Counts = { numerator: number; denominator: number }
/** A value's rows; the denominator is null for a dimension that has none of its own. */
export type DriverCounts = { numerator: number; denominator: number | null }
/** One value of one dimension: its own numerator and denominator rows in the window and in the preceding window. `value: null` is the rest, summed as `other`. */
export type DriverInput = { dimension: string; value: string | null; current: DriverCounts; baseline: DriverCounts }
export type DrilldownEvidence = { table: string; ids: string[] }

export type HypothesisInput = {
  signal: AnomalySignal
  htxProfileId: string
  window: DayWindow
  /** What the server decides about the data (demo installation: synthetic, otherwise real); it is replaced by `insufficient_evidence` below the minimum sample. */
  dataStatus: Exclude<DataProvenance, 'insufficient_evidence'>
  current: Counts
  baseline: Counts
  drivers: DriverInput[]
  evidence: DrilldownEvidence
}

export type Hypothesis = {
  hypothesis_id: string
  kpi_id: AnomalySignal
  method_version: 1
  htx_profile_id: string
  state: 'ok' | 'insufficient_evidence'
  data_status: DataProvenance
  claim_level: typeof CLAIM_LEVEL
  observed: {
    numerator: number
    denominator: number
    current_value: number | null
    baseline_value: number | null
    baseline_n: number
    baseline_unavailable_reason: 'current_below_minimum_sample' | 'baseline_below_minimum_sample' | null
    window: DayWindow & { time_zone: typeof TIME_ZONE }
    baseline_window: DayWindow & { time_zone: typeof TIME_ZONE }
  }
  /** `count` of `of` rows in the window and `baseline_count` of `baseline_of` before it; a value's own rate is given only when its own `of` meets the minimum sample. */
  correlated_drivers: {
    dimension: string; value: string | null
    count: number; of: number | null; rate: number | null
    baseline_count: number; baseline_of: number | null; baseline_rate: number | null
    share_of_delta: number | null
  }[]
  confounders: string[]
  evidence_refs: DrilldownEvidence[]
  verification_action: { title_vi: string; owner_role: 'accountant' | 'officer' } | null
}

/** One division, one rounding (half up), three decimals. Never called with a zero divisor. */
const ratio = (numerator: number, divisor: number): number => Math.round((numerator * 1000) / divisor) / 1000

const DAY = /^\d{4}-\d{2}-\d{2}$/
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)
const isRealDay = (day: string) => DAY.test(day) && new Date(dayMs(day)).toISOString().startsWith(day)
const addDays = (day: string, n: number) => new Date(dayMs(day) + n * 86_400_000).toISOString().slice(0, 10)
const daysIn = (w: DayWindow) => (dayMs(w.to) - dayMs(w.from)) / 86_400_000 + 1

/** The same number of days right before `w`. */
export function precedingWindow(w: DayWindow): DayWindow {
  const n = daysIn(w)
  return { from: addDays(w.from, -n), to: addDays(w.from, -1) }
}

/** `from` and `to` are Vietnam calendar days, both included: `from` <= `to`, at most 92 days, `to` before `today` (whole days only). */
export function validateWindow(from: string | null, to: string | null, today: string): DayWindow {
  if (!from || !to || !isRealDay(from) || !isRealDay(to)) throw new ValidationError('Cần nêu khoảng ngày from và to dạng YYYY-MM-DD, là ngày có thật.')
  if (from > to) throw new ValidationError('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
  if (daysIn({ from, to }) > MAX_WINDOW_DAYS) throw new ValidationError(`Khoảng ngày tối đa ${MAX_WINDOW_DAYS} ngày.`)
  if (to >= today) throw new ValidationError('Ngày kết thúc phải trước hôm nay: chỉ nhận các ngày đã trọn.')
  return { from, to }
}

export function buildHypothesis(input: HypothesisInput): Hypothesis {
  const { signal, current, baseline } = input
  const text = SIGNAL_TEXT[signal]
  const min = MIN_SAMPLE[signal]
  const enough = current.denominator >= min
  const baselineEnough = enough && baseline.denominator >= min
  const shareDivisor = current.numerator * baseline.denominator - baseline.numerator * current.denominator
  // Integers: the overall rate moved by at least MIN_RATE_CHANGE_POINTS points when |C/Nc - P/Np| * 100 >= points, that is |shareDivisor| * 100 >= points * Nc * Np.
  const moved = baselineEnough && Math.abs(shareDivisor) * 100 >= MIN_RATE_CHANGE_POINTS * current.denominator * baseline.denominator
  // The change in the rate is split by integers: (c_v * Np - p_v * Nc) / (C * Np - P * Nc). A value's share reflects its volume as well as its rate, so it is never given for a person.
  const share = (d: DriverInput) => (moved && !PERSON_DIMENSIONS.includes(d.dimension) ? ratio(d.current.numerator * baseline.denominator - d.baseline.numerator * current.denominator, shareDivisor) : null)
  const own = (c: DriverCounts) => (c.denominator !== null && c.denominator >= min ? ratio(c.numerator, c.denominator) : null)
  const of = (d: DriverInput, c: DriverCounts) => (NUMERATOR_ONLY_DIMENSIONS.includes(d.dimension) ? null : c.denominator)
  const rate = (d: DriverInput, c: DriverCounts) => (NUMERATOR_ONLY_DIMENSIONS.includes(d.dimension) ? null : own(c))
  const window = { ...input.window, time_zone: TIME_ZONE }
  return {
    hypothesis_id: `${signal}:${input.window.from}..${input.window.to}`,
    kpi_id: signal,
    method_version: 1,
    htx_profile_id: input.htxProfileId,
    state: enough ? 'ok' : 'insufficient_evidence',
    data_status: enough ? input.dataStatus : 'insufficient_evidence',
    claim_level: CLAIM_LEVEL,
    observed: {
      numerator: current.numerator,
      denominator: current.denominator,
      current_value: enough ? ratio(current.numerator, current.denominator) : null,
      baseline_value: baselineEnough ? ratio(baseline.numerator, baseline.denominator) : null,
      baseline_n: baseline.denominator,
      baseline_unavailable_reason: !enough ? 'current_below_minimum_sample' : baselineEnough ? null : 'baseline_below_minimum_sample',
      window,
      baseline_window: { ...precedingWindow(input.window), time_zone: TIME_ZONE },
    },
    correlated_drivers: input.drivers.map((d) => ({
      dimension: d.dimension, value: d.value,
      count: d.current.numerator, of: of(d, d.current), rate: rate(d, d.current),
      baseline_count: d.baseline.numerator, baseline_of: of(d, d.baseline), baseline_rate: rate(d, d.baseline),
      share_of_delta: share(d),
    })),
    confounders: text.confounders,
    evidence_refs: [input.evidence],
    verification_action: current.numerator > 0 ? { title_vi: text.action(current.numerator), owner_role: text.owner_role } : null,
  }
}

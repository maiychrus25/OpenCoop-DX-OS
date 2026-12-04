// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ANOMALY_SIGNALS, MAX_WINDOW_DAYS, SIGNAL_ROLES, type AnomalySignal, type DayWindow } from '@/domain/anomaly/drilldown'

// Pure helpers of the drill-down screen: labels, date and number text, and the window rules the screen applies before it sends.
// The screen states what was recorded; it never says a figure is abnormal, never names a cause, never forecasts.

export const SIGNAL_LABEL: Record<AnomalySignal, string> = {
  'ticket.void_rate': 'Tỷ lệ hủy phiếu cân',
  'batch.out_of_band_rate': 'Tỷ lệ mẻ sao lệch dải',
}

const SIGNAL_NOUN: Record<AnomalySignal, string> = { 'ticket.void_rate': 'phiếu', 'batch.out_of_band_rate': 'mẻ' }
export const noun = (signal: AnomalySignal): string => SIGNAL_NOUN[signal]

export const DIMENSION_CAPTION: Record<string, string> = {
  created_by_id: 'Theo người cân',
  void_reason: 'Theo lý do hủy',
  grade_id: 'Theo phẩm cấp',
  hour_of_day: 'Theo giờ trong ngày',
  shift: 'Theo ca',
  master_name: 'Theo thợ sao',
  grade: 'Theo phẩm cấp thành phẩm',
}

export const DATA_STATUS_LABEL = { real: 'Số thật', synthetic: 'Dữ liệu mẫu', insufficient_evidence: 'Chưa đủ dữ liệu' } as const

export const OWNER_ROLE_LABEL = { accountant: 'kế toán', officer: 'cán bộ' } as const

/** What the evidence ids are: the numerator's records of the signal ("phiếu hủy" or "mẻ lệch dải"). */
const EVIDENCE_NOUN: Record<AnomalySignal, string> = { 'ticket.void_rate': 'phiếu hủy', 'batch.out_of_band_rate': 'mẻ lệch dải' }
export const evidenceNoun = (signal: AnomalySignal): string => EVIDENCE_NOUN[signal]

/** The signals a role may read, in the order the domain lists them (SIGNAL_ROLES is the one list). */
export const signalsFor = (role: 'manager' | 'accountant' | 'officer'): AnomalySignal[] =>
  ANOMALY_SIGNALS.filter((signal) => SIGNAL_ROLES[signal].includes(role))

/** A fraction with three decimals as a percentage with one decimal and a Vietnamese decimal comma: 0.075 is "7,5%". */
export function percentText(fraction: number): string {
  return `${(Math.round(fraction * 1000) / 10).toFixed(1).replace('.', ',')}%`
}

/** The comparison sentence for two rates, in plain words; the difference is in percentage points, one decimal. */
export function comparisonSentence(current: number, baseline: number): string {
  const tenths = (Math.round(current * 1000) - Math.round(baseline * 1000)) / 10
  // Equal only after rounding to one decimal: the sentence says so, rather than claiming the rates are identical.
  if (tenths === 0) return 'Hai khoảng có tỷ lệ như nhau khi làm tròn đến một chữ số thập phân.'
  const size = Math.abs(tenths).toFixed(1).replace('.', ',')
  return `Khoảng này ${tenths > 0 ? 'cao hơn' : 'thấp hơn'} ${size} điểm phần trăm so với khoảng trước.`
}

/** The counts of one signal in words: "3 phiếu hủy trên 40 phiếu cân". */
export function countSentence(signal: AnomalySignal, numerator: number, denominator: number): string {
  if (signal === 'ticket.void_rate') return `${numerator} phiếu hủy trên ${denominator} phiếu cân`
  return `${numerator} mẻ lệch dải trên ${denominator} mẻ đã xong`
}

/** A Vietnam calendar day `YYYY-MM-DD` as `DD/MM/YYYY`. */
export const dayText = (day: string): string => day.split('-').reverse().join('/')

/** The day `days` away from a `YYYY-MM-DD` day: calendar arithmetic only, no time zone involved. */
export function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** The seven whole Vietnam days that end yesterday; `today` is the Vietnam day of now, never the browser's own day. */
export function defaultWindow(today: string): DayWindow {
  return { from: shiftDay(today, -7), to: shiftDay(today, -1) }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const isRealDay = (day: string) => DAY.test(day) && new Date(Date.parse(`${day}T00:00:00Z`)).toISOString().startsWith(day)

/** The first rule the window breaks, as a sentence, or null. Mirrors validateWindow in the domain file, which the API runs. */
export function windowProblem(from: string, to: string, today: string): string | null {
  if (!isRealDay(from) || !isRealDay(to)) return 'Chọn đủ ngày bắt đầu và ngày kết thúc.'
  if (from > to) return 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1 > MAX_WINDOW_DAYS) return `Khoảng ngày tối đa ${MAX_WINDOW_DAYS} ngày.`
  if (to >= today) return 'Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.'
  return null
}

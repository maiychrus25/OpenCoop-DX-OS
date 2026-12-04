// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { formatVnd } from '@/lib/ledger/money'
import type { FigureView } from './types'

const VN_OFFSET_MS = 7 * 3600_000

/** "dd/mm/yyyy HH:mm" in Vietnam time. Vietnam keeps a fixed UTC+7 with no daylight saving, so a fixed offset is exact. */
export function formatVnDateTime(iso: string): string {
  const vn = new Date(Date.parse(iso) + VN_OFFSET_MS).toISOString()
  return `${vn.slice(8, 10)}/${vn.slice(5, 7)}/${vn.slice(0, 4)} ${vn.slice(11, 16)}`
}

export const UNIT_LABEL: Record<FigureView['unit'], string> = { VND: 'VND', kg: 'kg', ratio: 'tỷ lệ', hours: 'giờ', USD: 'USD' }

/** Labels for the aggregation codes the catalog holds; a code not listed here is shown as it is. */
export const AGGREGATION_LABEL: Record<string, string> = { sum: 'Cộng dồn', ratio: 'Tỷ lệ', median_p90: 'Trung vị và phân vị 90' }

/** Labels for the severities of a data quality item (`DqSeverity`). */
export const SEVERITY_LABEL: Record<string, string> = { P0_BLOCKER: 'Chặn số (P0)', P1_WARN: 'Cảnh báo (P1)', P2_INFO: 'Thông tin (P2)' }

/**
 * A ratio as a percentage with one decimal, Vietnamese format: "0.935" → "93,5%", "0.9355" → "93,6%". The rounding is done on the decimal
 * text (half up, no float), so a half is never lost. Null for a value that is not a plain decimal.
 */
function percent(value: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  const digits = fraction.padEnd(4, '0')
  // Tenths of a percent are the first three decimals of the ratio; the fourth decides the half.
  const tenths = BigInt(whole + digits.slice(0, 3)) + (digits[3] >= '5' ? BigInt(1) : BigInt(0))
  const ten = BigInt(10)
  return `${sign && tenths > BigInt(0) ? '-' : ''}${tenths / ten},${tenths % ten}%`
}

/** The stored decimal text as the reader sees it, with its unit: a ratio as a percentage (or as stored when it is not a decimal), VND grouped for Vietnam, the other units as stored. */
export function formatFigureValue(figure: FigureView, value: string): string {
  if (figure.unit === 'ratio') return percent(value) ?? `${value} ${UNIT_LABEL.ratio}`
  const shown = figure.unit === 'VND' && /^-?\d+$/.test(value) ? formatVnd(value) : value
  return `${shown} ${UNIT_LABEL[figure.unit]}`
}

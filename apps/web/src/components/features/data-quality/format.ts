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

export const UNIT_LABEL: Record<FigureView['unit'], string> = { VND: 'VND', kg: 'kg', ratio: 'tỷ lệ', hours: 'giờ' }

/** Labels for the aggregation codes the catalog holds; a code not listed here is shown as it is. */
export const AGGREGATION_LABEL: Record<string, string> = { sum: 'Cộng dồn', ratio: 'Tỷ lệ', median_p90: 'Trung vị và phân vị 90' }

/** Labels for the severities of a data quality item (`DqSeverity`). */
export const SEVERITY_LABEL: Record<string, string> = { P0_BLOCKER: 'Chặn số (P0)', P1_WARN: 'Cảnh báo (P1)', P2_INFO: 'Thông tin (P2)' }

/** A ratio as a percentage with one decimal, Vietnamese format: "0.935" → "93,5%". Rounded to one decimal before the division, so no float artefact shows. */
const percent = (value: string) =>
  `${(Math.round(Number(value) * 1000) / 10).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`

/** The stored decimal text as the reader sees it, with its unit: a ratio as a percentage, VND grouped for Vietnam, the other units as stored. */
export function formatFigureValue(figure: FigureView, value: string): string {
  if (figure.unit === 'ratio') return percent(value)
  const shown = figure.unit === 'VND' && /^-?\d+$/.test(value) ? formatVnd(value) : value
  return `${shown} ${UNIT_LABEL[figure.unit]}`
}

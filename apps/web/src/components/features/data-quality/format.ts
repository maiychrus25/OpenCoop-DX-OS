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

/** The stored decimal text as the reader sees it: VND grouped for Vietnam, the other units as stored (their scale is kept). */
export function formatFigureValue(figure: FigureView, value: string): string {
  return figure.unit === 'VND' && /^-?\d+$/.test(value) ? formatVnd(value) : value
}

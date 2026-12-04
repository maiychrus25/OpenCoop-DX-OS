// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock, MinusCircle, type LucideIcon } from 'lucide-react'
import { Pill } from '@/components/ui/Pill'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { formatFigureValue, formatVnDateTime, UNIT_LABEL } from './format'
import styles from './data-quality.module.css'
import type { FigureView, QualityLevel, QualityStatus } from './types'

const TONE: Record<QualityLevel, 'ok' | 'wait' | 'bad' | 'muted'> = { good: 'ok', warn: 'wait', bad: 'bad', neutral: 'muted' }

// Each state has its own icon and its own name for assistive technology: colour is never the only signal.
const ICON: Record<QualityStatus, { Icon: LucideIcon; name: string }> = {
  ok: { Icon: CheckCircle2, name: 'Đạt' },
  zero: { Icon: MinusCircle, name: 'Bằng 0' },
  stale: { Icon: Clock, name: 'Cũ' },
  missing: { Icon: CircleDashed, name: 'Thiếu' },
  error: { Icon: AlertTriangle, name: 'Lỗi' },
  not_applicable: { Icon: Ban, name: 'Không áp dụng' },
}

const REASON_TEXT: Record<string, string> = { PACK_NOT_ENABLED: 'HTX chưa bật gói ngành chè.' }

function statusLabel(figure: FigureView): string {
  const { badge } = figure
  switch (badge.quality_status) {
    case 'ok':
    case 'zero':
      return DATA_PROVENANCE_LABELS_VI[badge.data_status]
    case 'stale':
      return `Số cũ, chưa cập nhật từ ${figure.as_of ? formatVnDateTime(figure.as_of) : 'chưa rõ'}`
    case 'missing':
      return badge.reason === 'NO_PUBLISHED_SNAPSHOT' ? 'Chưa công bố' : 'Chưa đủ dữ liệu'
    case 'error':
      return 'Lỗi đọc nguồn'
    case 'not_applicable':
      return 'Không áp dụng'
  }
}

/** The value line, only for a figure whose stored value is current or old-but-labelled: an error or a missing value shows none. */
function valueLine(figure: FigureView): string | null {
  const { badge, value } = figure
  if (value === null || !['ok', 'zero', 'stale'].includes(badge.quality_status)) return null
  const shown = `${formatFigureValue(figure, value)} ${UNIT_LABEL[figure.unit]}`
  if (badge.quality_status !== 'zero') return shown
  return `${shown} · Không có phát sinh${badge.coverage.rows !== null ? ` (${badge.coverage.rows} bản ghi)` : ''}`
}

/** The quality badge of one figure: its status with icon, its value when it has one, and the version, as-of time, coverage and provisional flag. */
export function DataQualityBadge({ figure }: { figure: FigureView }) {
  const { badge } = figure
  const { Icon, name } = ICON[badge.quality_status]
  const value = valueLine(figure)
  const reason = badge.quality_status === 'not_applicable' && badge.reason ? REASON_TEXT[badge.reason] : undefined

  return (
    <div className={styles.badge}>
      <Pill tone={TONE[badge.level]} size="md">
        <Icon size={14} role="img" aria-label={name} />
        {statusLabel(figure)}
      </Pill>
      {value !== null && <p className={styles.value}>{value}</p>}
      {reason && <p className={styles.note}>{reason}</p>}
      <p className={styles.meta}>
        <span>{badge.version_label}</span>
        <span>{figure.as_of ? `Tính đến ${formatVnDateTime(figure.as_of)}` : 'Tính đến: chưa có'}</span>
        <span>{badge.coverage.rows !== null ? `Số bản ghi: ${badge.coverage.rows}` : 'Số bản ghi: chưa có'}</span>
        {badge.provisional && <span>Tạm tính</span>}
      </p>
    </div>
  )
}

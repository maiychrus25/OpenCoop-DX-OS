// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock, MinusCircle, type LucideIcon } from 'lucide-react'
import { Pill } from '@/components/ui/Pill'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { formatFigureValue, formatVnDateTime, SEVERITY_LABEL } from './format'
import styles from './data-quality.module.css'
import type { FigureBadge, FigureView, QualityLevel, QualityStatus } from './types'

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
const NOT_APPLICABLE_TEXT = 'Số này không áp dụng cho HTX này.'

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
  const shown = formatFigureValue(figure, value)
  if (badge.quality_status !== 'zero') return shown
  const records = badge.coverage.rows !== null ? ` (${badge.coverage.rows} bản ghi)` : ''
  // A rate of 0% over records is activity, so only the count is said; "nothing happened" is for a sum or a count of zero.
  if (figure.unit === 'ratio') return `${shown}${records}`
  return `${shown} · Không có phát sinh${records}`
}

/** The quality badge of one figure: its status with icon, its value when it has one, the count of its open issues, and the version, as-of time, coverage and provisional flag. */
export function DataQualityBadge({ figure }: { figure: FigureView }) {
  const { badge } = figure
  const { Icon, name } = ICON[badge.quality_status]
  const value = valueLine(figure)
  const note = badge.quality_status === 'not_applicable' ? (REASON_TEXT[badge.reason ?? ''] ?? NOT_APPLICABLE_TEXT) : null
  const openCount = badge.open_issues.length

  return (
    <div className={styles.badge}>
      <Pill tone={TONE[badge.level]} size="md">
        <Icon size={14} role="img" aria-label={name} />
        {statusLabel(figure)}
      </Pill>
      {value !== null && <p className={styles.value}>{value}</p>}
      {note && <p className={styles.note}>{note}</p>}
      {openCount > 0 && <p className={styles.note}>{`${openCount} sự cố đang mở`}</p>}
      <p className={styles.meta}>
        <span>{badge.version_label}</span>
        <span>{figure.as_of ? `Tính đến ${formatVnDateTime(figure.as_of)}` : 'Tính đến: chưa có'}</span>
        <span>{badge.coverage.rows !== null ? `Số bản ghi: ${badge.coverage.rows}` : 'Số bản ghi: chưa có'}</span>
        {badge.provisional && <span>Tạm tính</span>}
      </p>
    </div>
  )
}

/** The open data quality items of one figure, by rule id and severity only: never the free text of an item. Nothing when there are none. */
export function OpenIssueList({ issues }: { issues: FigureBadge['open_issues'] }) {
  if (issues.length === 0) return null
  return (
    <section className={styles.panel} aria-labelledby="open-issues-title">
      <h3 id="open-issues-title" className={styles.panelTitle}>Sự cố đang mở</h3>
      <ul className={styles.chain}>
        {issues.map((issue) => (
          <li key={issue.id}>{`${issue.rule_id} · ${SEVERITY_LABEL[issue.severity] ?? issue.severity}`}</li>
        ))}
      </ul>
    </section>
  )
}

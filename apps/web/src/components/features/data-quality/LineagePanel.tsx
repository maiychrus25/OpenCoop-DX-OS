// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AGGREGATION_LABEL, formatVnDateTime } from './format'
import styles from './data-quality.module.css'
import type { FigureLineage } from './types'

export const REDACTED_TEXT = 'Không có quyền xem'

/** The source description as text. A field the viewer may not see comes as `{ redacted: true }` and reads as a plain sentence. */
function sourceText(value: unknown): string {
  if (value === null || value === undefined) return 'chưa có'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(sourceText).join(', ')
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 1 && entries[0][0] === 'redacted' && entries[0][1] === true) return REDACTED_TEXT
  return entries.map(([key, inner]) => `${key}: ${sourceText(inner)}`).join('; ')
}

const WINDOW_LABEL: Record<string, string> = { window: 'Theo khoảng ngày', instant: 'Tại một thời điểm', period: 'Theo kỳ quyết toán', rolling_28d: '28 ngày gần nhất' }
const STATUS_LABEL: Record<string, string> = { active: 'Đang dùng', deprecated: 'Cũ, chỉ để so sánh' }

/** Only the kind of who published, never an id: `manager:<id>` reads as the manager's role. */
function publishedByText(publishedBy: string | null): string {
  if (publishedBy === null) return 'chưa có'
  if (publishedBy === 'manager' || publishedBy.startsWith('manager:')) return 'Trưởng HTX'
  if (publishedBy === 'scheduler') return 'Lịch chạy tự động'
  return 'Không rõ'
}

/** The drill-through: where the number came from, its formula, its source and the figures it replaced. */
export function LineagePanel({ lineage }: { lineage: FigureLineage }) {
  const { definition } = lineage
  return (
    <section className={styles.panel} aria-labelledby="lineage-title">
      <h2 id="lineage-title" className={styles.panelTitle}>Số này lấy từ đâu</h2>
      <dl className={styles.facts}>
        <dt>Công thức</dt>
        <dd className={styles.code}>{lineage.formula_ref}</dd>
        <dt>Kiểu kỳ</dt>
        <dd>{WINDOW_LABEL[definition.window_kind] ?? definition.window_kind}</dd>
        <dt>Cách tổng hợp</dt>
        <dd>{AGGREGATION_LABEL[definition.aggregation] ?? definition.aggregation}</dd>
        <dt>Nguồn dữ liệu</dt>
        <dd>{sourceText(definition.source)}</dd>
        <dt>Ghi chú thay đổi</dt>
        <dd>{definition.change_note}</dd>
        <dt>Trạng thái công thức</dt>
        <dd>{STATUS_LABEL[definition.status] ?? definition.status}</dd>
        <dt>Mã băm nguồn</dt>
        <dd className={styles.code}>{lineage.source_hash ?? 'chưa có'}</dd>
        <dt>Người công bố</dt>
        <dd>{publishedByText(lineage.published_by)}</dd>
      </dl>
      {lineage.chain.length > 0 && (
        <>
          <h3 className={styles.panelTitle}>Các lần công bố trước</h3>
          <ol className={styles.chain}>
            {lineage.chain.map((entry, index) => (
              <li key={`${index}-${entry.created_at}`}>
                Tính đến {formatVnDateTime(entry.as_of)}, ghi lúc {formatVnDateTime(entry.created_at)}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}

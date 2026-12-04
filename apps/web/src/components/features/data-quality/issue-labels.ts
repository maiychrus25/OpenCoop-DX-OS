// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataQualityIssueView } from '@/application/data-quality/DataQualityIssueUseCases'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { DqDimension, DqSeverity, DqStatus } from '@/domain/data-quality/rules'

export const STATUS_VALUES: readonly DqStatus[] = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED']
export const CLOSED_STATUSES: readonly DqStatus[] = ['RESOLVED', 'DISMISSED']

export const STATUS_LABEL: Record<DqStatus, string> = {
  OPEN: 'Mới',
  ACKNOWLEDGED: 'Đã nhận',
  RESOLVED: 'Đã xử lý',
  DISMISSED: 'Đã bỏ qua',
}

export const SEVERITY_LABEL: Record<DqSeverity, string> = {
  P0_BLOCKER: 'Chặn (P0)',
  P1_WARN: 'Cảnh báo (P1)',
  P2_INFO: 'Thông tin (P2)',
}

export const DIMENSION_LABEL: Record<DqDimension, string> = {
  completeness: 'Đầy đủ',
  freshness: 'Độ mới',
  validity: 'Hợp lệ',
}

/** Only these detail keys are shown, each with its own label: the writer's hashes are evidence, not for the screen. */
const DETAIL_LABELS: Record<string, string> = { error: 'Mã lỗi khi đọc nguồn' }
// The only writer stores an upper-case code (SOURCE_ERROR); a phone number or a name can never match this.
const SHORT_CODE = /^[A-Z][A-Z0-9_]{0,31}$/

/** The item as the queue screen gets it. The user ids of the view never make it this far. */
export interface IssueRow {
  id: string
  rule_id: string
  severity: DqSeverity
  dimension: DqDimension
  source_table: string
  source_record_id: string
  status: DqStatus
  exclude_from_kpi: boolean
  data_status: DataProvenance
  detected_at: string
  acknowledged_at: string | null
  resolved_at: string | null
  resolution_note: string | null
  resolution_ref: string | null
  detail: { label: string; value: string }[]
}

/** The rows of `detail` the screen shows: a whitelisted key whose value is a number, a boolean or a short code. */
export function detailRows(detail: Record<string, unknown> | null): { label: string; value: string }[] {
  if (!detail) return []
  return Object.entries(DETAIL_LABELS).flatMap(([key, label]) => {
    const value = detail[key]
    if (typeof value === 'number' || typeof value === 'boolean') return [{ label, value: String(value) }]
    if (typeof value === 'string' && SHORT_CODE.test(value)) return [{ label, value }]
    return []
  })
}

export function toIssueRow(issue: DataQualityIssueView): IssueRow {
  return {
    id: issue.id,
    rule_id: issue.rule_id,
    severity: issue.severity,
    dimension: issue.dimension,
    source_table: issue.source_table,
    source_record_id: issue.source_record_id,
    status: issue.status,
    exclude_from_kpi: issue.exclude_from_kpi,
    data_status: issue.data_status,
    detected_at: issue.detected_at,
    acknowledged_at: issue.acknowledged_at,
    resolved_at: issue.resolved_at,
    resolution_note: issue.resolution_note,
    resolution_ref: issue.resolution_ref,
    detail: detailRows(issue.detail),
  }
}

/** A date and time on the Vietnam clock, whatever the time zone of the machine that renders it. */
export function formatVnTime(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(iso))
}

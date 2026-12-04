// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { detailRows, formatVnTime, toIssueRow } from '@/components/features/data-quality/issue-labels'
import type { DataQualityIssueView } from '@/application/data-quality/DataQualityIssueUseCases'

describe('detailRows', () => {
  test('renders the source error code and nothing else', () => {
    expect(detailRows({ error: 'SOURCE_ERROR', stored_hash: 'ab'.repeat(32), new_hash: 'cd'.repeat(32) })).toEqual([
      { label: 'Mã lỗi khi đọc nguồn', value: 'SOURCE_ERROR' },
    ])
  })

  test('never renders a value that is not a short code: a name, a phone, an email or a nested value', () => {
    expect(detailRows({ error: 'Nguyễn Văn A' })).toEqual([])
    expect(detailRows({ error: '0901 234 567' })).toEqual([])
    expect(detailRows({ error: 'a@b.vn' })).toEqual([])
    expect(detailRows({ error: { code: 'SOURCE_ERROR' } })).toEqual([])
    expect(detailRows({ error: null })).toEqual([])
  })

  // Turns red if a shape other than an upper-case code (a phone number, a name, a mixed-case string) is shown.
  test('only an upper-case code is shown under error', () => {
    expect(detailRows({ error: '0901234567' })).toEqual([])
    expect(detailRows({ error: 'Nguyen' })).toEqual([])
    expect(detailRows({ error: 'SOURCE_ERROR' })).toEqual([{ label: 'Mã lỗi khi đọc nguồn', value: 'SOURCE_ERROR' }])
  })

  test('no detail gives no rows', () => {
    expect(detailRows(null)).toEqual([])
  })
})

describe('formatVnTime', () => {
  test('shows the Vietnam clock, whatever the machine time zone', () => {
    // 02:00 UTC is 09:00 in Vietnam (UTC+7).
    expect(formatVnTime('2026-12-03T02:00:00.000Z')).toContain('09:00')
  })
})

describe('toIssueRow', () => {
  // Turns red if a user id of the view is copied into the row: the row is what the page sends to the browser.
  test('copies no user id into the row', () => {
    const view: DataQualityIssueView = {
      id: 'dq-1', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER', dimension: 'validity', source_table: 'core.metric_observations',
      source_record_id: 'rec-1', status: 'RESOLVED', owner_role: 'manager', exclude_from_kpi: false, data_status: 'real', detail: null,
      detected_at: '2026-12-03T02:00:00.000Z', acknowledged_at: '2026-12-03T03:00:00.000Z', resolved_at: '2026-12-03T04:00:00.000Z',
      resolution_note: 'Đã đối chiếu lại nguồn, số đúng', resolution_ref: null,
      acknowledged_by_id: 'usr-ack-9f3c', resolved_by_id: 'usr-res-7d2e',
    }
    const row = toIssueRow(view)
    expect(Object.keys(row).filter((key) => key.endsWith('_by_id'))).toEqual([])
    expect(JSON.stringify(row)).not.toContain('usr-')
  })
})

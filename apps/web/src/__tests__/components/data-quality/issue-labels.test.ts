// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { detailRows, formatVnTime } from '@/components/features/data-quality/issue-labels'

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

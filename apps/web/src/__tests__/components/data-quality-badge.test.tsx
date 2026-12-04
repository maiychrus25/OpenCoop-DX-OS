// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import { DataQualityBadge } from '@/components/features/data-quality/DataQualityBadge'
import type { MetricFigureView } from '@/domain/metrics/figure'
import type { DataQualityBadge as Badge } from '@/domain/metrics/quality'

const badge = (overrides: Partial<Badge>): Badge => ({
  quality_status: 'ok',
  level: 'good',
  data_status: 'real',
  source: 'app_tea.fresh_leaf_tickets.net_kg',
  owner: 'purchasing_key_user',
  version_label: 'leaf.net_kg@1',
  coverage: { rows: 4, denominator: null },
  provisional: false,
  reason: null,
  open_issues: [],
  ...overrides,
})

const figure = (overrides: Omit<Partial<MetricFigureView>, 'badge'> & { badge?: Partial<Badge> }): MetricFigureView => {
  const { badge: badgeOverrides, ...rest } = overrides
  return {
    metric_id: 'leaf.net_kg',
    version: 1,
    unit: 'kg',
    scope: 'htx',
    value: '12.5',
    numerator: null,
    denominator: null,
    state: 'ok',
    published: true,
    observation_id: 'obs-1',
    period_from: '2026-11-27T17:00:00.000Z',
    period_to: '2026-11-28T17:00:00.000Z',
    as_of: '2026-11-28T17:00:00.000Z',
    read_at: '2026-11-28T17:00:00.000Z',
    badge: badge(badgeOverrides ?? {}),
    ...rest,
  }
}

// A figure with no value must never show a digit 0 as its value.
const expectNoZeroValue = () => expect(screen.queryByText(/^0(\D|$)/)).toBeNull()

describe('DataQualityBadge', () => {
  it('ok: shows the value with its unit and the real-data label', () => {
    render(<DataQualityBadge figure={figure({})} />)
    expect(screen.getByText('12.5 kg')).toBeInTheDocument()
    expect(screen.getByText('Dữ liệu thực tế')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Đạt' })).toBeInTheDocument()
  })

  it('zero: shows 0 with the no-activity sentence and the number of records', () => {
    render(<DataQualityBadge figure={figure({ value: '0', state: 'ok', badge: { quality_status: 'zero', level: 'good' } })} />)
    expect(screen.getByText('0 kg · Không có phát sinh (4 bản ghi)')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Bằng 0' })).toBeInTheDocument()
  })

  it('missing: a figure with no published snapshot says so and shows no value', () => {
    render(<DataQualityBadge figure={figure({ value: null, state: 'missing', published: false, as_of: null, badge: { quality_status: 'missing', level: 'warn', data_status: 'insufficient_evidence', coverage: { rows: null, denominator: null }, reason: 'NO_PUBLISHED_SNAPSHOT' } })} />)
    expect(screen.getByText('Chưa công bố')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Thiếu' })).toBeInTheDocument()
    expectNoZeroValue()
  })

  it('error: says the source could not be read and shows no value, even when an older one is stored', () => {
    render(<DataQualityBadge figure={figure({ value: '5.0', state: 'error', badge: { quality_status: 'error', level: 'bad' } })} />)
    expect(screen.getByText('Lỗi đọc nguồn')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Lỗi' })).toBeInTheDocument()
    expect(screen.queryByText('5.0 kg')).toBeNull()
  })

  it('error with no stored value: says the source could not be read and shows no digit 0', () => {
    render(<DataQualityBadge figure={figure({ value: null, state: 'missing', published: false, as_of: null, badge: { quality_status: 'error', level: 'bad', coverage: { rows: null, denominator: null } } })} />)
    expect(screen.getByText('Lỗi đọc nguồn')).toBeInTheDocument()
    expectNoZeroValue()
  })

  it('not applicable: says the figure does not apply and gives the reason in words, with no value', () => {
    render(<DataQualityBadge figure={figure({ value: null, state: 'na', published: false, as_of: null, badge: { quality_status: 'not_applicable', level: 'neutral', coverage: { rows: null, denominator: null }, reason: 'PACK_NOT_ENABLED' } })} />)
    expect(screen.getByText('Không áp dụng')).toBeInTheDocument()
    expect(screen.getByText('HTX chưa bật gói ngành chè.')).toBeInTheDocument()
    expectNoZeroValue()
  })

  it('stale: shows the old value and from when it was last updated, in Vietnam time', () => {
    render(<DataQualityBadge figure={figure({ as_of: '2026-11-27T10:00:00.000Z', badge: { quality_status: 'stale', level: 'warn' } })} />)
    expect(screen.getByText('Số cũ, chưa cập nhật từ 27/11/2026 17:00')).toBeInTheDocument()
    expect(screen.getByText('12.5 kg')).toBeInTheDocument()
  })

  it('always shows the version, the as-of time in Vietnam time and the coverage, and says a provisional figure is provisional', () => {
    render(<DataQualityBadge figure={figure({ badge: { provisional: true } })} />)
    expect(screen.getByText('leaf.net_kg@1')).toBeInTheDocument()
    expect(screen.getByText('Tính đến 29/11/2026 00:00')).toBeInTheDocument()
    expect(screen.getByText('Số bản ghi: 4')).toBeInTheDocument()
    expect(screen.getByText('Tạm tính')).toBeInTheDocument()
  })

  it('formats a VND figure with Vietnamese grouping', () => {
    render(<DataQualityBadge figure={figure({ value: '970000', unit: 'VND', metric_id: 'payable.open_total_vnd' })} />)
    expect(screen.getByText('970.000 VND')).toBeInTheDocument()
  })

  it('a ratio figure shows its percentage with one decimal in Vietnamese format', () => {
    render(<DataQualityBadge figure={figure({ value: '0.935', unit: 'ratio', metric_id: 'ai.proposal_approval_rate', badge: { version_label: 'ai.proposal_approval_rate@1' } })} />)
    expect(screen.getByText('93,5%')).toBeInTheDocument()
  })

  it('a zero ratio with records shows its percentage and the count, not "Không có phát sinh"', () => {
    render(<DataQualityBadge figure={figure({ value: '0', unit: 'ratio', metric_id: 'ticket.void_rate', badge: { quality_status: 'zero', level: 'good', version_label: 'ticket.void_rate@1' } })} />)
    expect(screen.getByText('0,0% (4 bản ghi)')).toBeInTheDocument()
    expect(screen.queryByText(/Không có phát sinh/)).toBeNull()
  })

  it('a zero VND figure keeps the no-activity sentence', () => {
    render(<DataQualityBadge figure={figure({ value: '0', unit: 'VND', metric_id: 'leaf.amount_vnd', badge: { quality_status: 'zero', level: 'good' } })} />)
    expect(screen.getByText('0 VND · Không có phát sinh (4 bản ghi)')).toBeInTheDocument()
  })

  it('a ratio is rounded half up on its decimal text: 0.9355 is 93,6%', () => {
    render(<DataQualityBadge figure={figure({ value: '0.9355', unit: 'ratio', metric_id: 'ai.proposal_approval_rate', badge: { version_label: 'ai.proposal_approval_rate@1' } })} />)
    expect(screen.getByText('93,6%')).toBeInTheDocument()
  })

  it('a ratio that is not a plain decimal is shown as stored, never as NaN', () => {
    render(<DataQualityBadge figure={figure({ value: 'abc', unit: 'ratio', metric_id: 'ai.proposal_approval_rate', badge: { version_label: 'ai.proposal_approval_rate@1' } })} />)
    expect(screen.getByText('abc tỷ lệ')).toBeInTheDocument()
    expect(screen.queryByText(/NaN/)).toBeNull()
  })

  it('a figure with open issues shows only their count, not the rule ids', () => {
    const issues = [
      { id: 'dq-1', rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' },
      { id: 'dq-2', rule_id: 'DQ-FRESH-06', severity: 'P1_WARN' },
    ]
    render(<DataQualityBadge figure={figure({ badge: { open_issues: issues } })} />)
    expect(screen.getByText('2 sự cố đang mở')).toBeInTheDocument()
    expect(screen.queryByText(/DQ-VAL-07/)).toBeNull()
  })

  it('not applicable for another reason says the figure does not apply to this cooperative, without the code', () => {
    render(<DataQualityBadge figure={figure({ value: null, state: 'na', published: false, as_of: null, badge: { quality_status: 'not_applicable', level: 'neutral', coverage: { rows: null, denominator: null }, reason: 'SOME_OTHER_CODE' } })} />)
    expect(screen.getByText('Số này không áp dụng cho HTX này.')).toBeInTheDocument()
    expect(screen.queryByText(/SOME_OTHER_CODE/)).toBeNull()
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { HpdiMiniResultView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'

const TITLE = 'Mức HPDI-Mini (tự đánh giá)'

const fresh: HpdiMiniResultView = {
  snapshotId: 'snap-1',
  assessedAt: '2026-11-20T03:00:00.000Z',
  methodId: 'hpdi-mini@1.0.0',
  formulaMethodId: 'hpdi-formula@1.0.0',
  labelVi: TITLE,
  warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng',
  isOfficialScore: false,
  freshness: 'fresh',
  dataStatus: 'real',
  scores: { H: 60, P: 10, D: 30, I: 30 },
  level: 2,
  radar: { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: { H: 0.6, P: 1 / 3, D: 1, I: 1 } },
  source: { respondentRoles: ['manager', 'officer'], respondentCount: 2 },
  coverage: { answeredRoles: 2, expectedRoles: 3 },
}

const state = (overrides: Partial<HpdiMiniStateView>): HpdiMiniStateView => ({
  role: 'manager',
  canStart: false,
  canSubmit: false,
  canExport: false,
  draft: null,
  latest: null,
  full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: 'không dùng trong thẻ này' },
  ...overrides,
})

const LOCKED = 'Đánh giá đầy đủ theo bộ chỉ số DTI: chưa mở vì bộ tiêu chí chưa được duyệt'

describe('HpdiMiniCard', () => {
  it('shows the load error in its own region when the state failed to load', () => {
    render(<HpdiMiniCard state={null} />)
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Chưa tải được mức HPDI-Mini.')
  })

  it('says "Chưa đánh giá" with a start button for the manager, and never shows a score', () => {
    const { container } = render(<HpdiMiniCard state={state({ canStart: true })} />)
    expect(screen.getByText('Chưa đánh giá')).toBeInTheDocument()
    const start = screen.getByRole('button', { name: 'Bắt đầu tự đánh giá' })
    expect(start).toBeDisabled()
    expect(start).toHaveAttribute('title', 'Sẽ mở ở bước sau')
    expect(container.querySelector('svg')).toBeNull()
    expect(container.textContent).not.toMatch(/Mức \d/)
    expect(screen.getByText(LOCKED)).toBeInTheDocument()
  })

  it('has no start button for a role that cannot start an assessment', () => {
    render(<HpdiMiniCard state={state({ role: 'officer' })} />)
    expect(screen.getByText('Chưa đánh giá')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows how many roles have answered while the assessment is collecting', () => {
    render(<HpdiMiniCard state={state({ canSubmit: true, draft: { assessmentId: 'a1', rowVersion: 1, startedAt: '2026-12-01T00:00:00.000Z', answeredRoles: ['manager', 'accountant'], respondentCount: 2, myAnswers: null } })} />)
    expect(screen.getByText('Đang thu ý kiến: 2/3 vai đã trả lời')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Trả lời tự đánh giá' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Xem và chốt kết quả' })).toBeDisabled()
  })

  it('shows the title, the level, the four scores with the radar, the source and the provenance of a fresh result', () => {
    const { container } = render(<HpdiMiniCard state={state({ latest: fresh })} />)
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByText('Tự đánh giá nhanh — không phải DTI/HPDI thực chứng')).toBeInTheDocument()
    expect(screen.getByText('Mức 2')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /H 60 trên 100/ })).toBeInTheDocument()
    expect(screen.getByText('Tự khai bởi 2 người (vai quản lý, cán bộ), chốt ngày 20/11/2026')).toBeInTheDocument()
    expect(screen.getByText('Loại dữ liệu: Dữ liệu thực tế')).toBeInTheDocument()
    expect(screen.getByText('Phương pháp: hpdi-mini@1.0.0')).toBeInTheDocument()
    expect(container).not.toHaveTextContent('/ 100')
    expect(screen.getByText(LOCKED)).toBeInTheDocument()
  })

  it('shows only the stale sentence for a result older than 90 days, with no numbers and no radar', () => {
    const { container } = render(<HpdiMiniCard state={state({ canStart: true, latest: { ...fresh, freshness: 'stale', dataStatus: 'insufficient_evidence', scores: null, level: null, radar: null } })} />)
    expect(screen.getByText('Chưa đủ bằng chứng: lần tự đánh giá gần nhất ngày 20/11/2026 đã quá 90 ngày')).toBeInTheDocument()
    expect(container.querySelector('svg')).toBeNull()
    expect(container).not.toHaveTextContent('H 60')
    expect(container).not.toHaveTextContent('Mức 2')
    expect(screen.getByRole('button', { name: 'Bắt đầu tự đánh giá' })).toBeDisabled()
  })
})

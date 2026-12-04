// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { HpdiMiniResultView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'

// The card's actions read the router; only the router is replaced here.
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }))

const TITLE = 'Mức HPDI-Mini (tự đánh giá)'
const VIEW_LABEL = 'Nhãn do view cấp'
// The five DTI level names and the phrase the design forbids (docs/masterplan/wave2/WP03-02.md section 6).
const FORBIDDEN_LEVEL_NAMES = ['Khởi động', 'Xuất phát', 'Tăng tốc', 'Tối ưu', 'Tinh anh', 'Cấp độ DTI']

// 20/10/10 for P/D/I gives H 60, a combination that exists under H = 100 - P - D - I.
const fresh: HpdiMiniResultView = {
  snapshotId: 'snap-1',
  assessedAt: '2026-11-20T03:00:00.000Z',
  methodId: 'hpdi-mini@1.0.0',
  formulaMethodId: 'hpdi-formula@1.0.0',
  labelVi: VIEW_LABEL,
  warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng',
  isOfficialScore: false,
  freshness: 'fresh',
  dataStatus: 'real',
  scores: { H: 60, P: 20, D: 10, I: 10 },
  level: 2,
  radar: { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: { H: 0.6, P: 20 / 30, D: 10 / 30, I: 10 / 30 } },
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

const collecting = { assessmentId: 'a1', rowVersion: 1, startedAt: '2026-12-01T00:00:00.000Z', answeredRoles: ['manager', 'accountant'] as ('manager' | 'accountant')[], respondentCount: 2, myAnswers: null }
const LOCKED = 'Đánh giá đầy đủ theo bộ chỉ số DTI: chưa mở vì bộ tiêu chí chưa được duyệt'

const allStates: [string, HpdiMiniStateView | null][] = [
  ['error', null],
  ['not assessed', state({ canStart: true })],
  ['collecting', state({ canSubmit: true, draft: collecting })],
  ['fresh', state({ latest: fresh })],
  ['stale', state({ canStart: true, latest: { ...fresh, freshness: 'stale', dataStatus: 'insufficient_evidence', scores: null, level: null, radar: null } })],
]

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
    expect(start).toBeEnabled()
    // The start button is live now, so no "coming later" tooltip is left on it.
    expect(start).not.toHaveAttribute('title')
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
    render(<HpdiMiniCard state={state({ canSubmit: true, draft: collecting })} />)
    expect(screen.getByText('Đang thu ý kiến: 2/3 vai đã trả lời')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Trả lời tự đánh giá' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Xem và chốt kết quả' })).toBeEnabled()
  })

  it('shows the title, the level, the four scores with the radar, the source and the provenance of a fresh result', () => {
    const { container } = render(<HpdiMiniCard state={state({ latest: fresh })} />)
    expect(screen.getByRole('region', { name: VIEW_LABEL })).toBeInTheDocument()
    expect(screen.getByText('Tự đánh giá nhanh — không phải DTI/HPDI thực chứng')).toBeInTheDocument()
    expect(screen.getByText('Mức 2')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /H: 60 \(trục tối đa 100\)/ })).toBeInTheDocument()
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
    expect(container).not.toHaveTextContent('H: 60')
    expect(container.textContent).not.toMatch(/Mức \d/)
    expect(screen.getByRole('button', { name: 'Bắt đầu tự đánh giá' })).toBeEnabled()
  })

  it('a fresh result has no start button, even when the state allows a start', () => {
    render(<HpdiMiniCard state={state({ canStart: true, latest: fresh })} />)
    expect(screen.queryByRole('button', { name: 'Bắt đầu tự đánh giá' })).toBeNull()
  })

  it('a stale result has the start button', () => {
    const stale = { ...fresh, freshness: 'stale' as const, dataStatus: 'insufficient_evidence' as const, scores: null, level: null, radar: null }
    render(<HpdiMiniCard state={state({ canStart: true, latest: stale })} />)
    expect(screen.getByRole('button', { name: 'Bắt đầu tự đánh giá' })).toBeEnabled()
  })

  it('takes the title from the view labelVi, and uses the domain constant only where there is no view', () => {
    const { unmount } = render(<HpdiMiniCard state={state({ latest: fresh })} />)
    expect(screen.getByRole('region', { name: VIEW_LABEL })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument()
    unmount()
    render(<HpdiMiniCard state={state({ canStart: true })} />)
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument()
  })

  it.each(allStates)('in the %s state, no "/ 100", "/100" or "trên 100" is read or drawn', (_name, value) => {
    const { container } = render(<HpdiMiniCard state={value} />)
    expect(container.innerHTML).not.toMatch(/\/ ?100|trên 100/)
    expect(container.textContent).not.toMatch(/\/ ?100|trên 100/)
  })

  it.each(allStates)('in the %s state, no DTI level name or "Cấp độ DTI" appears in the text or the HTML, title included', (_name, value) => {
    const { container } = render(<HpdiMiniCard state={value} />)
    for (const name of FORBIDDEN_LEVEL_NAMES) {
      expect(container.textContent).not.toContain(name)
      expect(container.innerHTML).not.toContain(name)
    }
  })

  it('takes the constant title when labelVi is empty', () => {
    render(<HpdiMiniCard state={state({ latest: { ...fresh, labelVi: '' } })} />)
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument()
  })
})

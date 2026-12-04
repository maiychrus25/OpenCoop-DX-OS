// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import ManagerDataQualityPage from '@/app/manager/data-quality/page'
import { METRIC_CATALOG } from '@/domain/metrics/catalog'
import type { MetricDefinitionRow, PublishedMetricObservation } from '@/domain/metrics/ports/MetricFigureRepository'
import { requireTenant } from '@/lib/api/tenant'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'

// The only mocks: the session (tenant), the switch and the two repositories the read use case reads. The use case and the page run for real.
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/flags/metric-shadow', () => ({ isMetricShadowEnabled: jest.fn() }))
const mockFigures = { latest: jest.fn(), chain: jest.fn(), definition: jest.fn() }
const mockIssues = { openFor: jest.fn(), openWithPrefix: jest.fn() }
jest.mock('@/infrastructure/db/metrics/PrismaMetricObservationRepository', () => ({ PrismaMetricObservationRepository: jest.fn(() => mockFigures) }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({ PrismaDataQualityIssueRepository: jest.fn(() => mockIssues) }))

const USER_ID = 'user-123'
const NOW = new Date('2026-12-04T03:00:00Z')
const tenantAs = (role: string) => ({ userId: USER_ID, role, htxCode: 'HTX-1', htxProfileId: 'htx-1', enabledPacks: ['tea-core'] })

const leafRow = (overrides: Partial<PublishedMetricObservation> = {}): PublishedMetricObservation => ({
  id: 'obs-1',
  metric_id: 'leaf.net_kg',
  version: 1,
  scope_key: 'htx',
  as_of: new Date('2026-12-04T00:00:00Z'),
  state: 'ok',
  value: '12.5',
  numerator: null,
  denominator: null,
  period_from: new Date('2026-12-02T17:00:00Z'),
  period_to: new Date('2026-12-03T17:00:00Z'),
  data_status: 'real',
  detail: null,
  quality: { rows: 4 },
  read_at: '2026-12-04T00:00:00Z',
  source_hash: 'hash-leaf',
  published_by: `manager:${USER_ID}`,
  supersedes_id: null,
  created_at: new Date('2026-12-04T00:00:00Z'),
  ...overrides,
})

const leafDefinition: MetricDefinitionRow = {
  metric_id: 'leaf.net_kg',
  version: 1,
  window_kind: 'window',
  aggregation: 'sum',
  formula_ref: 'leaf.net_kg@1',
  // A field the viewer may not see arrives redacted; the page reads it as a plain sentence.
  source: { table: 'app_tea.fresh_leaf_tickets', amount: { redacted: true } },
  change_note: 'Bản đầu',
  status: 'active',
}

// The rows the repository holds for this cooperative: a figure is read only when a row matches its metric, version and scope.
let rows: PublishedMetricObservation[] = []

async function renderPage(search: Record<string, string> = {}) {
  return render(await ManagerDataQualityPage({ searchParams: search }))
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW)
  jest.clearAllMocks()
  rows = []
  ;(isMetricShadowEnabled as jest.Mock).mockReturnValue(true)
  ;(requireTenant as jest.Mock).mockResolvedValue(tenantAs('manager'))
  mockFigures.latest.mockImplementation(async (_htx: string, metricId: string, version: number, scope: string | null) =>
    rows.find((r) => r.metric_id === metricId && r.version === version && (scope === null ? r.scope_key.startsWith('period:') : r.scope_key === scope)) ?? null,
  )
  mockFigures.chain.mockResolvedValue([])
  mockFigures.definition.mockImplementation(async (metricId: string) => (metricId === 'leaf.net_kg' ? leafDefinition : null))
  mockIssues.openFor.mockResolvedValue([])
  mockIssues.openWithPrefix.mockResolvedValue([])
})

afterEach(() => {
  jest.useRealTimers()
})

describe('manager data-quality page', () => {
  it('switch off answers 404 before the tenant is read', async () => {
    ;(isMetricShadowEnabled as jest.Mock).mockReturnValue(false)
    await expect(ManagerDataQualityPage({ searchParams: {} })).rejects.toMatchObject({ digest: 'NEXT_NOT_FOUND' })
    expect(requireTenant).not.toHaveBeenCalled()
  })

  it('an officer is not allowed', async () => {
    ;(requireTenant as jest.Mock).mockResolvedValue(tenantAs('officer'))
    await expect(ManagerDataQualityPage({ searchParams: {} })).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;.*\/unauthorized/) })
    expect(mockFigures.latest).not.toHaveBeenCalled()
  })

  it('the list shows one badge per figure', async () => {
    await renderPage()
    const expected = METRIC_CATALOG.filter((m) => m.status === 'active' && m.roles.includes('manager')).length
    const badges = screen.getAllByRole('img', { name: /^(Đạt|Bằng 0|Cũ|Thiếu|Lỗi|Không áp dụng)$/ })
    expect(badges).toHaveLength(expected)
  })

  it('a selected figure shows its lineage and a redacted field reads "Không có quyền xem"', async () => {
    rows = [leafRow()]
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(screen.getByText('Số này lấy từ đâu')).toBeInTheDocument()
    expect(screen.getAllByText('leaf.net_kg@1').length).toBeGreaterThan(0)
    expect(screen.getByText('table: app_tea.fresh_leaf_tickets; amount: Không có quyền xem')).toBeInTheDocument()
    expect(screen.getByText('Trưởng HTX')).toBeInTheDocument()
  })

  it('a figure the door answers 404 for shows the sentence, not an error', async () => {
    await renderPage({ metric: 'settlement.period_total_vnd', version: '1', scope: 'period:KY-2026-11' })
    expect(screen.getByText('Kỳ quyết toán chưa có số đã công bố.')).toBeInTheDocument()
  })

  it('no user id reaches the HTML', async () => {
    rows = [leafRow()]
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(document.body.innerHTML).toContain('Trưởng HTX')
    expect(document.body.innerHTML).not.toContain(USER_ID)
  })

  it('a selected figure has a way back to the list', async () => {
    rows = [leafRow()]
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(screen.getByRole('link', { name: 'Về danh sách' })).toHaveAttribute('href', '/manager/data-quality')
  })

  it('a figure with open issues lists each rule and severity', async () => {
    rows = [leafRow()]
    mockIssues.openFor.mockResolvedValue([
      { id: 'dq-1', rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' },
      { id: 'dq-2', rule_id: 'DQ-FRESH-06', severity: 'P1_WARN' },
    ])
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(screen.getByText('Sự cố đang mở')).toBeInTheDocument()
    expect(screen.getByText('DQ-VAL-07 · Chặn số (P0)')).toBeInTheDocument()
    expect(screen.getByText('DQ-FRESH-06 · Cảnh báo (P1)')).toBeInTheDocument()
  })

  it('a figure without open issues shows no issue block', async () => {
    rows = [leafRow()]
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(screen.queryByText('Sự cố đang mở')).toBeNull()
    expect(screen.queryByText(/sự cố đang mở/)).toBeNull()
  })

  it('the lineage names the aggregation in Vietnamese and never shows the bare code', async () => {
    rows = [leafRow()]
    await renderPage({ metric: 'leaf.net_kg', version: '1', scope: 'htx' })
    expect(screen.getByText('Cộng dồn')).toBeInTheDocument()
    expect(screen.queryByText('sum')).toBeNull()
  })
})

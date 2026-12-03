// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// WP04-03: nothing prints "null/100" or a made-up number; the neutral texts are shown for a withheld score and a failed source.

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { CoreDashboard } from '@/components/features/core-dashboard/CoreDashboard'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { computeVitalitySnapshot, type VitalityRawSignals, type VitalityUnavailable } from '@/domain/vitality/organization-vitality'

jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

const compute = (r: VitalityRawSignals, provenance: DataProvenance = 'real') => computeVitalitySnapshot(r, provenance)

const unavailable: VitalityUnavailable = { unavailable: true, reason: 'source_error' }

const raw = (): VitalityRawSignals => ({
  finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
  people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
  operations: { hasData: true, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
  market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
  governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
})

const overview = (snapshot: ReturnType<typeof computeVitalitySnapshot>): VitalityOverview => ({
  htxCode: 'DN',
  orgName: 'HTX thử',
  season: '2026-Q4',
  snapshot,
  adoptedPlan: null,
  draftPlan: null,
  pendingProposalId: null,
})

const measured = (): VitalityRawSignals => ({
  finance: { hasData: true, income30dVnd: 100, expense30dVnd: 50, netCashflow30dVnd: 50, postingCount30d: 3, overdueSettlements: 0 },
  people: { hasData: true, activeMembers: 4, totalMembers: 4, linkedAccounts: 4, departmentCount: 2 },
  operations: { hasData: true, totalAssets: 2, assignedAssets: 1, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 5, totalOpsRecords30d: 5 },
  market: { hasData: true, salesCount30d: 5, prevSalesCount30d: 4, customerSessions30d: 1, unattendedHandoffs: 0 },
  governance: { hasData: true, proposalsDecided30d: 3, proposalsApproved30d: 3, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: 2 },
})

describe('VitalityStrategyPanel', () => {
  test('a withheld composite shows "Chưa đủ dữ liệu", the 0/5 badge and "Chưa có dữ liệu" per pillar', () => {
    const snapshot = compute(raw()) // operations has only an app count: 0 measured pillars
    render(<VitalityStrategyPanel initialData={overview(snapshot)} />)
    expect(screen.queryByText(/null/)).toBeNull()
    expect(screen.queryByText(/95/)).toBeNull()
    expect(screen.getByText('Chưa đủ dữ liệu')).toBeInTheDocument() // the composite badge
    expect(screen.getByText('0/5 trụ cột')).toBeInTheDocument()
    expect(screen.getAllByText('Chưa có dữ liệu')).toHaveLength(5)
    expect(screen.queryByText(/chưa phải điểm chính thức/)).toBeNull()
  })

  test('partial evidence reads "Chưa đủ bằng chứng", and a failed pillar source reads "Không đọc được dữ liệu"', () => {
    const r = measured()
    r.finance = { ...r.finance, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0 } // postings but no income
    r.people = { ...r.people, hasData: false, sourceError: true }
    render(<VitalityStrategyPanel initialData={overview(compute(r))} />)
    expect(screen.getByText('Chưa đủ bằng chứng')).toBeInTheDocument()
    expect(screen.getByText('Không đọc được dữ liệu')).toBeInTheDocument()
    expect(screen.getByText('3/5 trụ cột')).toBeInTheDocument()
  })

  test('the not-official label is shown at 3/5 as well, and a pillar without a score draws no progress bar', () => {
    const r = measured()
    r.market = { ...r.market, hasData: false }
    r.governance = { ...r.governance, hasData: false }
    const { container } = render(<VitalityStrategyPanel initialData={overview(compute(r))} />)
    expect(screen.getByText('3/5 trụ cột')).toBeInTheDocument()
    expect(screen.getByText('Đo trên 3/5 trụ cột — chưa phải điểm chính thức')).toBeInTheDocument()
    expect(container.querySelectorAll('[style*="width"]')).toHaveLength(3) // one bar per measured pillar only
  })

  test.each([
    ['real', 'Dữ liệu thực tế'],
    ['synthetic', 'Dữ liệu tổng hợp (mô phỏng)'],
  ] as const)('prints the provenance label for %s data next to the coverage badge', (provenance, label) => {
    render(<VitalityStrategyPanel initialData={overview(compute(measured(), provenance))} />)
    // the badge plus every scored pillar (5) carry it
    expect(screen.getAllByText(label)).toHaveLength(6)
  })

  test('below three measured pillars the provenance label is "Chưa đủ bằng chứng"', () => {
    render(<VitalityStrategyPanel initialData={overview(compute(raw(), 'real'))} />)
    expect(screen.getAllByText('Chưa đủ bằng chứng').length).toBeGreaterThan(0)
    expect(screen.queryByText('Dữ liệu thực tế')).toBeNull()
  })

  test('a composite is always shown with the label "Đo trên X/5 trụ cột — chưa phải điểm chính thức" (also at 5/5)', () => {
    render(<VitalityStrategyPanel initialData={overview(compute(measured()))} />)
    expect(screen.getByText('Đo trên 5/5 trụ cột — chưa phải điểm chính thức')).toBeInTheDocument()
    expect(screen.getByText('5/5 trụ cột')).toBeInTheDocument()
  })

  test('a failed source shows "Không đọc được dữ liệu" and no propose button', () => {
    render(<VitalityStrategyPanel initialData={unavailable} />)
    expect(screen.getByText('Không đọc được dữ liệu sức sống tổ chức')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByTestId('vitality-propose-btn')).toBeNull()
  })

  test('null renders nothing (the dashboard had no vitality to show)', () => {
    const { container } = render(<VitalityStrategyPanel initialData={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('CoreDashboard vitality pulse bar (accountant and officer)', () => {
  const props = { userName: 'Lan', htxName: 'HTX', cards: [] }

  test('a withheld composite shows "Chưa đủ dữ liệu", never null/100', () => {
    render(<CoreDashboard role="officer" {...props} vitalityData={overview(compute(raw()))} />)
    expect(screen.getByText(/Sức sống tổ chức: Chưa đủ dữ liệu/)).toBeInTheDocument()
    expect(screen.queryByText(/null/)).toBeNull()
  })

  test('a published composite carries the not-official label', () => {
    render(<CoreDashboard role="accountant" {...props} vitalityData={overview(compute(measured()))} />)
    expect(screen.getByText(/chưa phải điểm chính thức/)).toBeInTheDocument()
  })

  test('the withheld pulse bar shows the coverage and the provenance next to "Chưa đủ dữ liệu"', () => {
    render(<CoreDashboard role="officer" {...props} vitalityData={overview(compute(raw(), 'synthetic'))} />)
    expect(screen.getByText(/Chưa đủ dữ liệu · 0\/5 trụ cột · Chưa đủ bằng chứng/)).toBeInTheDocument()
  })

  test('a published composite on the pulse bar shows the provenance label', () => {
    render(<CoreDashboard role="officer" {...props} vitalityData={overview(compute(measured(), 'synthetic'))} />)
    const bar = screen.getByLabelText('Sức sống tổ chức')
    expect(bar.textContent).toContain('chưa phải điểm chính thức) · Dữ liệu tổng hợp (mô phỏng)')
    expect(bar.textContent!.match(/5\/5 trụ cột/g)).toHaveLength(1) // the coverage is said once
  })

  test('a failed source shows "Không đọc được dữ liệu"', () => {
    render(<CoreDashboard role="accountant" {...props} vitalityData={unavailable} />)
    expect(screen.getByText(/Không đọc được dữ liệu/)).toBeInTheDocument()
  })

  test('no vitality data renders no pulse bar', () => {
    render(<CoreDashboard role="officer" {...props} vitalityData={null} />)
    expect(screen.queryByLabelText('Sức sống tổ chức')).toBeNull()
  })
})

describe('every shown number says what it is (WP04 round 3)', () => {
  test('a scored pillar prints the provenance label next to its score; a pillar without a score does not', () => {
    const r = measured()
    r.market = { ...r.market, hasData: false }
    render(<VitalityStrategyPanel initialData={overview(compute(r, 'synthetic'))} />)
    // badge + four scored pillars
    expect(screen.getAllByText('Dữ liệu tổng hợp (mô phỏng)')).toHaveLength(5)
  })

  test('the strategy heading no longer claims real data', () => {
    const o = overview(compute(measured(), 'synthetic'))
    o.draftPlan = { id: 'x', season: '2026-Q4', status: 'draft', goals: [{ key: 'k', label_vi: 'Mục tiêu', unit_vi: 'điểm', baseline: 1, target: 2, direction: 'up' }], priorities: ['p'], initiatives: [], warnings: [], proposalId: null, adoptedBy: null, adoptedAt: null, createdAt: '2026-12-02T00:00:00.000Z' } as never
    render(<VitalityStrategyPanel initialData={o} />)
    expect(screen.getByText('Mục tiêu đo lường')).toBeInTheDocument()
    expect(screen.queryByText(/từ dữ liệu thật/)).toBeNull()
  })
})

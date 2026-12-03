// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// WP04-03: nothing prints "null/100" or a made-up number; the neutral texts are shown for a withheld score and a failed source.

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { CoreDashboard } from '@/components/features/core-dashboard/CoreDashboard'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import { computeVitalitySnapshot, type VitalityRawSignals, type VitalityUnavailable } from '@/domain/vitality/organization-vitality'

jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

const unavailable: VitalityUnavailable = { unavailable: true, reason: 'source_error' }

const raw = (): VitalityRawSignals => ({
  finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
  people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
  operations: { hasData: true, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
  market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
  governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
})

const overview = (composite: boolean): VitalityOverview => ({
  htxCode: 'DN',
  orgName: 'HTX thử',
  season: '2026-Q4',
  snapshot: computeVitalitySnapshot(raw(), { composite }),
  adoptedPlan: null,
  draftPlan: null,
  pendingProposalId: null,
})

describe('VitalityStrategyPanel', () => {
  test('a withheld composite shows "Chưa đủ dữ liệu", and every pillar without a score shows it too', () => {
    render(<VitalityStrategyPanel initialData={overview(true)} />)
    expect(screen.queryByText(/null/)).toBeNull()
    expect(screen.queryByText(/95/)).toBeNull()
    // badge + five pillars
    expect(screen.getAllByText('Chưa đủ dữ liệu')).toHaveLength(6)
  })

  test('a failed source shows "Không đọc được dữ liệu" and no propose button', () => {
    render(<VitalityStrategyPanel initialData={unavailable} />)
    expect(screen.getByText('Không đọc được dữ liệu')).toBeInTheDocument()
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
    render(<CoreDashboard role="officer" {...props} vitalityData={overview(false)} />)
    expect(screen.getByText(/Sức sống tổ chức: Chưa đủ dữ liệu/)).toBeInTheDocument()
    expect(screen.queryByText(/null/)).toBeNull()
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

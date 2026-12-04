// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// Workspace layer: the strategy button makes a draft for display; it never sends anything for approval (Core WP19-03 N11).

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import { computeVitalitySnapshot, type VitalityRawSignals } from '@/domain/vitality/organization-vitality'

jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))

const raw: VitalityRawSignals = {
  finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
  people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
  operations: { hasData: false, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 0, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
  market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
  governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
}
const base: VitalityOverview = { htxCode: 'DN', orgName: 'HTX thử', season: '2026-Q4', snapshot: computeVitalitySnapshot(raw, 'real'), adoptedPlan: null, draftPlan: null, pendingProposalId: null }
const previewPlan = { id: 'preview-2026-Q4', season: '2026-Q4', status: 'draft' as const, goals: [], priorities: ['Ưu tiên một'], initiatives: [], warnings: [], proposalId: null, adoptedBy: null, adoptedAt: null, createdAt: '2026-12-05T00:00:00.000Z' }

test('the button makes a draft that is labelled as not stored and not sent for approval, with no approve button', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { ...base, draftPlan: previewPlan, pendingProposalId: null } }) })
  global.fetch = fetchMock as unknown as typeof fetch
  render(<VitalityStrategyPanel initialData={base} />)
  fireEvent.click(screen.getByTestId('vitality-propose-btn'))
  await waitFor(() => expect(screen.getByTestId('vitality-preview-note')).toBeInTheDocument())
  expect(screen.getByTestId('vitality-preview-note')).toHaveTextContent('không được lưu và chưa gửi duyệt')
  expect(screen.getByText('Bản nháp · Chưa gửi duyệt')).toBeInTheDocument()
  expect(screen.getByText('Ưu tiên một')).toBeInTheDocument()
  expect(screen.queryByTestId('vitality-approve-btn')).toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(1) // only the draft route; no call to a proposal or decision route
  expect(fetchMock.mock.calls[0][0]).toBe('/api/vitality/strategy-propose')
})

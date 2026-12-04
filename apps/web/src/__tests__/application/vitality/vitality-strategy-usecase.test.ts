/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GenerateVitalityStrategyUseCase } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import type { VitalityRawSignals } from '@/domain/vitality/organization-vitality'

const sampleSignals = (): VitalityRawSignals => ({
  finance: {
    hasData: true,
    income30dVnd: 465_000_000,
    expense30dVnd: 289_000_000,
    netCashflow30dVnd: 176_000_000,
    postingCount30d: 12,
    overdueSettlements: 1,
  },
  people: { hasData: true, activeMembers: 8, totalMembers: 8, linkedAccounts: 4, departmentCount: 4 },
  operations: { hasData: true, totalAssets: 6, assignedAssets: 5, overdueMaintenanceAssets: 1, enabledAppCount: 5, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
  market: { hasData: true, salesCount30d: 5, prevSalesCount30d: 4, customerSessions30d: 4, unattendedHandoffs: 1 },
  governance: { hasData: true, proposalsDecided30d: 4, proposalsApproved30d: 4, pendingProposals: 1, pendingOver24h: 0, medianDecisionHours: 3.5 },
})

describe('GenerateVitalityStrategyUseCase', () => {
  it('returns a strategy draft for display and creates no proposal, run or plan (a person must not write the agent\'s origin)', async () => {
    const adoptedFor = jest.fn(async () => null)
    const synthesize = jest.fn(async () => ({
      diagnosisVi: 'Dòng tiền dương tốt, cần xử lý 1 tài sản quá hạn bảo trì.',
      goals: [{ key: 'net_cashflow_vnd', label_vi: 'Dòng tiền ròng 30 ngày', unit_vi: '₫', baseline: 176_000_000, target: 197_120_000, direction: 'up' as const }],
      priorities: ['Xử lý tài sản quá hạn bảo trì', 'Tiếp nhận phiên khách hàng đang chờ'],
      initiatives: [{ kind: 'miniapp' as const, title_vi: 'Lập lịch bảo trì trên app Tài sản tổ chức' }],
      warnings: [],
      provider: 'anthropic',
      model: 'minimax/MiniMax-M3',
      tokensIn: 120,
      tokensOut: 90,
      externalCalls: 1,
    }))
    // The deps have no proposal, run or plan writer at all: there is nothing the use case could call to store anything.
    const useCase = new GenerateVitalityStrategyUseCase({ reader: { read: async () => sampleSignals() }, plans: { adoptedFor }, advisor: { synthesize } })

    const res = await useCase.execute({ htxCode: 'DN', orgName: 'Công ty Minh Phát', now: new Date('2026-12-02T10:00:00Z') })

    expect(res.pendingProposalId).toBeNull()
    expect(res.draftPlan).toMatchObject({ status: 'draft', proposalId: null, adoptedBy: null })
    expect(res.draftPlan?.priorities).toContain('Xử lý tài sản quá hạn bảo trì')
    expect(JSON.stringify(res)).not.toMatch(/origin|requested_by/)
  })
})

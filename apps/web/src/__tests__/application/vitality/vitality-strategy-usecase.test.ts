/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GenerateVitalityStrategyUseCase } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { strategyPlanValues } from '@/application/agent/actions/strategy-evidence'
import { canonicalJson, sha256Hex } from '@/domain/agent/evidence'
import type { StrategyPlan } from '@/domain/agent/strategy'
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
  it('generates a real strategy draft and links a strategy.adopt proposal', async () => {
    const savedPlans = new Map<string, StrategyPlan>()
    const createdProposals: Record<string, unknown>[] = []
    let linkedProposalId: string | null = null
    let finishedStatus: string | null = null

    const useCase = new GenerateVitalityStrategyUseCase({
      reader: { read: async () => sampleSignals() },
      plans: {
        insertDraftIfNone: async (input) => {
          const id = '11111111-1111-4111-8111-111111111111'
          savedPlans.set(id, {
            id,
            htxCode: input.htxCode,
            season: input.season,
            goals: input.goals,
            priorities: input.priorities,
            initiatives: input.initiatives,
            warnings: input.warnings,
            status: 'draft',
            proposalId: null,
            adoptedBy: null,
            adoptedAt: null,
            runId: input.runId,
            createdAt: new Date('2026-12-02T10:00:00Z'),
          })
          return { id }
        },
        findById: async (_htx, id) => savedPlans.get(id) ?? null,
        linkProposal: async (_htx, id, proposalId) => {
          linkedProposalId = proposalId
          const plan = savedPlans.get(id)
          if (plan) plan.proposalId = proposalId
        },
        remove: async (_htx, id) => {
          savedPlans.delete(id)
        },
        adoptedFor: async () => null,
      },
      proposals: {
        create: async (record) => {
          createdProposals.push(record as unknown as Record<string, unknown>)
          return { id: '22222222-2222-4222-8222-222222222222' }
        },
        createdSince: async () => false,
      },
      runs: {
        start: async () => ({ id: '33333333-3333-4333-8333-333333333333', correlationId: '44444444-4444-4444-8444-444444444444' }),
        finish: async (_htx, _id, input) => {
          finishedStatus = input.status
          return 'finished' as const
        },
      },
      advisor: {
        synthesize: async () => ({
          diagnosisVi: 'Dòng tiền dương tốt, cần xử lý 1 tài sản quá hạn bảo trì.',
          goals: [
            {
              key: 'net_cashflow_vnd',
              label_vi: 'Dòng tiền ròng 30 ngày',
              unit_vi: '₫',
              baseline: 176_000_000,
              target: 197_120_000,
              direction: 'up',
            },
          ],
          priorities: ['Xử lý tài sản quá hạn bảo trì', 'Tiếp nhận phiên khách hàng đang chờ'],
          initiatives: [{ kind: 'miniapp', title_vi: 'Lập lịch bảo trì trên app Tài sản tổ chức' }],
          warnings: [],
          provider: 'anthropic',
          model: 'minimax/MiniMax-M3',
          tokensIn: 120,
          tokensOut: 90,
          externalCalls: 1,
        }),
      },
      findOpenDraft: async () => null,
      supersedeOpenDraft: async () => {},
      loaders: {
        strategy_plans: async (_htx, id) => {
          const plan = savedPlans.get(id)
          return plan ? strategyPlanValues(plan) : null
        },
      },
    })

    const res = await useCase.execute({
      htxCode: 'DN',
      orgName: 'Công ty Minh Phát',
      forceRefresh: true,
      now: new Date('2026-12-02T10:00:00Z'),
    })

    expect(res.pendingProposalId).toBe('22222222-2222-4222-8222-222222222222')
    expect(linkedProposalId).toBe('22222222-2222-4222-8222-222222222222')
    expect(finishedStatus).toBe('ok')
    expect(createdProposals).toHaveLength(1)
    expect(res.draftPlan?.priorities).toContain('Xử lý tài sản quá hạn bảo trì')
    expect(sha256Hex(canonicalJson(strategyPlanValues(savedPlans.get('11111111-1111-4111-8111-111111111111')!)))).toHaveLength(64)
  })
})

/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  buildDeterministicStrategy,
  compositeLabelVi,
  computeVitalitySnapshot,
  pillarNoScoreLabelVi,
  type VitalityRawSignals,
} from '@/domain/vitality/organization-vitality'
import { toFiniteNumber } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'

const healthySignals = (): VitalityRawSignals => ({
  finance: {
    hasData: true,
    income30dVnd: 465_000_000,
    expense30dVnd: 289_000_000,
    netCashflow30dVnd: 176_000_000,
    postingCount30d: 12,
    overdueSettlements: 0,
  },
  people: {
    hasData: true,
    activeMembers: 8,
    totalMembers: 8,
    linkedAccounts: 6,
    departmentCount: 4,
  },
  operations: {
    hasData: true,
    totalAssets: 6,
    assignedAssets: 5,
    overdueMaintenanceAssets: 0,
    enabledAppCount: 5,
    validOpsRecords30d: 10,
    totalOpsRecords30d: 10,
  },
  market: {
    hasData: true,
    salesCount30d: 8,
    prevSalesCount30d: 6,
    customerSessions30d: 4,
    unattendedHandoffs: 0,
  },
  governance: {
    hasData: true,
    proposalsDecided30d: 10,
    proposalsApproved30d: 9,
    pendingProposals: 1,
    pendingOver24h: 0,
    medianDecisionHours: 4,
  },
})

describe('organization-vitality domain', () => {
  it('computes thriving vitality snapshot when all five pillars are healthy', () => {
    const snap = computeVitalitySnapshot(healthySignals())
    expect(snap.overallScore).not.toBeNull()
    expect(snap.overallScore!).toBeGreaterThanOrEqual(80)
    expect(snap.state).toBe('thriving')
    expect(snap.coverage).toEqual({ measuredPillars: 5, totalPillars: 5, labelVi: '5/5 trụ cột có dữ liệu' })
    expect(snap.pillars).toHaveLength(5)
    expect(snap.pillars.every((p) => p.score !== null && p.score >= 70 && p.reasonCode === null && p.dataStatus === 'real')).toBe(true)
  })

  it('a published composite is never an official score, even with five measured pillars', () => {
    const snap = computeVitalitySnapshot(healthySignals())
    expect(snap.isOfficialScore).toBe(false)
    expect(snap.dataStatus).toBe('real')
    expect(compositeLabelVi(snap.coverage)).toBe('Đo trên 5/5 trụ cột — chưa phải điểm chính thức')
    expect(compositeLabelVi({ measuredPillars: 3, totalPillars: 5, labelVi: '' })).toBe('Đo trên 3/5 trụ cột — chưa phải điểm chính thức')
  })

  it('withholds the composite below three measured pillars', () => {
    const sig = healthySignals()
    sig.finance.hasData = false
    sig.people.hasData = false
    sig.market.hasData = false
    const snap = computeVitalitySnapshot(sig)
    expect(snap.coverage.measuredPillars).toBe(2)
    expect(snap.overallScore).toBeNull()
    expect(snap.state).toBe('foundational')
    expect(snap.dataStatus).toBe('insufficient_evidence')
    const three = computeVitalitySnapshot({ ...sig, people: healthySignals().people })
    expect(three.coverage.measuredPillars).toBe(3)
    expect(three.overallScore).not.toBeNull()
  })

  it('gives every removed default a null score with a machine-readable reason', () => {
    const sig = healthySignals()
    sig.finance.income30dVnd = 0
    sig.people.departmentCount = 0
    sig.operations.totalOpsRecords30d = 0
    sig.market.prevSalesCount30d = 0
    sig.governance.proposalsDecided30d = 0
    const pillars = computeVitalitySnapshot(sig).pillars
    expect(pillars.every((p) => p.dataStatus === 'insufficient_evidence' && !p.degradedError && p.reasonVi)).toBe(true)
    expect(pillars.map((p) => [p.key, p.score, p.status, p.reasonCode])).toEqual([
      ['finance', null, 'no_data', 'no_income'],
      ['people', null, 'no_data', 'no_departments'],
      ['operations', null, 'no_data', 'no_assets_or_records'],
      ['market', null, 'no_data', 'no_prior_period'],
      ['governance', null, 'no_data', 'nothing_decided'],
    ])
  })

  it('gives no reason to a pillar that has a score and the hasData=false reasons to the ones without', () => {
    const empty = computeVitalitySnapshot({
      finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
      people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
      operations: { hasData: false, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 0, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
      market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
      governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
    })
    expect(empty.pillars.map((p) => p.reasonCode)).toEqual([
      'no_finance_records',
      'no_members',
      'no_assets_or_records',
      'no_market_activity',
      'nothing_decided',
    ])
    expect(empty.coverage).toEqual({ measuredPillars: 0, totalPillars: 5, labelVi: '0/5 trụ cột có dữ liệu' })
  })

  it('a pillar whose source failed is no_data / source_error / degradedError and the other four score normally', () => {
    const sig = healthySignals()
    sig.people = { ...sig.people, hasData: false, sourceError: true }
    const snap = computeVitalitySnapshot(sig)
    expect(snap.pillars[1]).toMatchObject({ status: 'no_data', score: null, reasonCode: 'source_error', degradedError: true, dataStatus: 'insufficient_evidence' })
    expect(snap.pillars.filter((p) => p.score !== null)).toHaveLength(4)
    expect(snap.coverage.measuredPillars).toBe(4)
    expect(pillarNoScoreLabelVi(snap.pillars[1])).toBe('Không đọc được dữ liệu')
  })

  it('assigns the no-score texts: nothing recorded = Chưa có dữ liệu, partial = Chưa đủ bằng chứng', () => {
    expect(pillarNoScoreLabelVi({ reasonCode: 'no_members' })).toBe('Chưa có dữ liệu')
    expect(pillarNoScoreLabelVi({ reasonCode: 'no_assets_or_records' })).toBe('Chưa có dữ liệu')
    expect(pillarNoScoreLabelVi({ reasonCode: 'no_income' })).toBe('Chưa đủ bằng chứng')
    expect(pillarNoScoreLabelVi({ reasonCode: 'no_prior_period' })).toBe('Chưa đủ bằng chứng')
  })

  it('diagnoses cash_strained and generates cash recovery strategy when cashflow is negative', () => {
    const sig = healthySignals()
    sig.finance = {
      hasData: true,
      income30dVnd: 120_000_000,
      expense30dVnd: 195_000_000,
      netCashflow30dVnd: -75_000_000,
      postingCount30d: 8,
      overdueSettlements: 2,
    }
    const snap = computeVitalitySnapshot(sig)
    expect(snap.state).toBe('cash_strained')
    expect(snap.weakestPillar?.key).toBe('finance')

    const plan = buildDeterministicStrategy(snap)
    expect(plan.goals.some((g) => g.key === 'net_cashflow_vnd')).toBe(true)
    const cashGoal = plan.goals.find((g) => g.key === 'net_cashflow_vnd')!
    expect(cashGoal.baseline).toBe(-75_000_000)
    expect(cashGoal.target).toBeGreaterThan(0)
    expect(plan.priorities.length).toBeGreaterThanOrEqual(2)
    expect(plan.initiatives.length).toBeGreaterThanOrEqual(2)
  })

  it('diagnoses ops_bottleneck when asset maintenance is overdue and decisions are stalled', () => {
    const sig = healthySignals()
    sig.operations.overdueMaintenanceAssets = 3
    sig.governance.pendingOver24h = 4
    sig.governance.medianDecisionHours = 36

    const snap = computeVitalitySnapshot(sig)
    expect(['ops_bottleneck', 'cash_strained']).toContain(snap.state)
    const plan = buildDeterministicStrategy(snap)
    expect(plan.initiatives.some((i) => i.kind === 'training' || i.kind === 'miniapp')).toBe(true)
  })

  it('handles an empty organization cleanly with foundational state and safe defaults', () => {
    const empty: VitalityRawSignals = {
      finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
      people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
      operations: { hasData: false, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 0, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
      market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
      governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
    }
    const snap = computeVitalitySnapshot(empty)
    expect(snap.overallScore).toBeNull()
    expect(snap.state).toBe('foundational')
    const plan = buildDeterministicStrategy(snap)
    expect(plan.priorities.length).toBeGreaterThanOrEqual(2)
  })

  it('parses Prisma Decimal objects, bigints, numbers, and strings safely via toFiniteNumber', () => {
    expect(toFiniteNumber({ toString: () => '465000000' })).toBe(465_000_000)
    expect(toFiniteNumber(BigInt(465_000_000))).toBe(465_000_000)
    expect(toFiniteNumber(289_000_000)).toBe(289_000_000)
    expect(toFiniteNumber('176000000')).toBe(176_000_000)
    expect(toFiniteNumber(null)).toBe(0)
    expect(toFiniteNumber(undefined)).toBe(0)
    expect(toFiniteNumber(Number.NaN)).toBe(0)
    expect(toFiniteNumber('not-a-number')).toBe(0)
  })
})

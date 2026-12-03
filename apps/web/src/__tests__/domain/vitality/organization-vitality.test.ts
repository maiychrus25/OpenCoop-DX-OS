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
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { toFiniteNumber } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'

// The domain function has no default provenance; the tests state it.
const compute = (raw: VitalityRawSignals, provenance: DataProvenance = 'real') => computeVitalitySnapshot(raw, provenance)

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
    const snap = compute(healthySignals())
    expect(snap.overallScore).not.toBeNull()
    expect(snap.overallScore!).toBeGreaterThanOrEqual(80)
    expect(snap.state).toBe('thriving')
    expect(snap.coverage).toEqual({ measuredPillars: 5, totalPillars: 5, labelVi: '5/5 trụ cột có dữ liệu' })
    expect(snap.pillars).toHaveLength(5)
    expect(snap.pillars.every((p) => p.score !== null && p.score >= 70 && p.reasonCode === null && p.dataStatus === 'real')).toBe(true)
  })

  it('a published composite is never an official score, even with five measured pillars', () => {
    const snap = compute(healthySignals())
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
    const snap = compute(sig)
    expect(snap.coverage.measuredPillars).toBe(2)
    expect(snap.overallScore).toBeNull()
    expect(snap.state).toBe('foundational')
    expect(snap.dataStatus).toBe('insufficient_evidence')
    const three = compute({ ...sig, people: healthySignals().people })
    expect(three.coverage.measuredPillars).toBe(3)
    expect(three.overallScore).not.toBeNull()
  })

  it('gives every removed default a null score with a machine-readable reason', () => {
    const sig = healthySignals()
    sig.finance.income30dVnd = 0
    sig.people.departmentCount = 0
    sig.operations.totalOpsRecords30d = 0 // assets but no records
    sig.market.prevSalesCount30d = 0
    sig.governance.proposalsDecided30d = 0
    const pillars = compute(sig).pillars
    expect(pillars.every((p) => p.dataStatus === 'insufficient_evidence' && !p.degradedError && p.reasonVi)).toBe(true)
    expect(pillars.map((p) => [p.key, p.score, p.status, p.reasonCode])).toEqual([
      ['finance', null, 'no_data', 'no_income'],
      ['people', null, 'no_data', 'no_departments'],
      ['operations', null, 'no_data', 'no_records'],
      ['market', null, 'no_data', 'no_prior_period'],
      ['governance', null, 'no_data', 'pending_not_decided'],
    ])
  })

  it('gives no reason to a pillar that has a score and the hasData=false reasons to the ones without', () => {
    const empty = compute({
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
    const snap = compute(sig)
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
    const snap = compute(sig)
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

    const snap = compute(sig)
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
    const snap = compute(empty)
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

describe('state and diagnosis come only from measured pillars (WP04 review round)', () => {

  it('finance unmeasured (expense only) cannot set cash_strained: foundational, and the text names no pillar', () => {
    const sig = healthySignals()
    sig.finance = { hasData: true, income30dVnd: 0, expense30dVnd: 50_000_000, netCashflow30dVnd: -50_000_000, postingCount30d: 3, overdueSettlements: 3 }
    const snap = compute(sig)
    expect(snap.pillars[0].reasonCode).toBe('no_income')
    expect(snap.state).toBe('foundational')
    expect(snap.diagnosisVi).toBe('Chưa đo được Tài chính & Dòng tiền; cần bổ sung dữ liệu để chẩn đoán.')
  })

  it('market unmeasured (no prior period) with unattended handoffs cannot set market_slowdown', () => {
    const sig = healthySignals()
    sig.market = { hasData: true, salesCount30d: 5, prevSalesCount30d: 0, customerSessions30d: 4, unattendedHandoffs: 2 }
    const snap = compute(sig)
    expect(snap.pillars[3].reasonCode).toBe('no_prior_period')
    expect(snap.state).toBe('foundational')
    expect(snap.diagnosisVi).toBe('Chưa đo được Khách hàng & Thị trường; cần bổ sung dữ liệu để chẩn đoán.')
  })

  it('governance unmeasured (only pending proposals) cannot set ops_bottleneck; the diagnosis does not blame governance', () => {
    const sig = healthySignals()
    sig.governance = { hasData: true, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 5, pendingOver24h: 4, medianDecisionHours: 36 }
    const snap = compute(sig)
    expect(snap.pillars[4].reasonCode).toBe('pending_not_decided')
    expect(snap.state).not.toBe('ops_bottleneck')
    expect(snap.state).toBe('thriving') // finance and market are measured and the composite is high
    expect(snap.diagnosisVi).toBe(
      `Sức sống tổng thể đạt ${snap.overallScore}/100 (Tăng trưởng khỏe). Điểm mạnh nhất là ${snap.strongestPillar!.nameVi}, sẵn sàng mở rộng có kiểm soát.`,
    )
    expect(snap.diagnosisVi).not.toContain('Nhịp Quyết định')
  })

  it('thriving needs finance AND market measured: three other pillars with a high composite are foundational', () => {
    const sig = healthySignals()
    sig.finance = { ...sig.finance, hasData: false }
    sig.market = { ...sig.market, hasData: false }
    const snap = compute(sig)
    expect(snap.coverage.measuredPillars).toBe(3)
    expect(snap.overallScore!).toBeGreaterThanOrEqual(72)
    expect(snap.state).toBe('foundational')
    expect(snap.stateLabelVi).not.toBe('Tăng trưởng khỏe')
    const text = JSON.stringify(buildDeterministicStrategy(snap))
    expect(text).not.toMatch(/dòng tiền dương|đà tăng trưởng|doanh thu 10%/)
    // one of the two missing is enough to block it
    const onlyMarketMissing = healthySignals()
    onlyMarketMissing.market = { ...onlyMarketMissing.market, hasData: false }
    expect(compute(onlyMarketMissing).state).toBe('foundational')
  })

  it('the diagnosis names the pillar that caused the state, not the weakest one', () => {
    const sig = healthySignals()
    sig.finance = { ...sig.finance, overdueSettlements: 2 } // cash_strained by overdue settlements, finance score stays >= 55
    sig.people = { ...sig.people, activeMembers: 2, linkedAccounts: 0 } // people is the weakest pillar
    const snap = compute(sig)
    expect(snap.weakestPillar!.key).toBe('people')
    expect(snap.state).toBe('cash_strained')
    expect(snap.diagnosisVi).toContain('vì còn 2 kỳ quyết toán quá hạn chi trả cho hộ.')
    expect(snap.diagnosisVi).not.toContain(snap.pillars[1].nameVi)
  })
})

describe('provenance of measured data is a parameter (WP04 review round)', () => {
  it.each([
    ['real', 'real'],
    ['synthetic', 'synthetic'],
  ] as const)('measured pillars and the snapshot carry %s; unmeasured pillars stay insufficient_evidence', (given, expected) => {
    const sig = healthySignals()
    sig.market = { ...sig.market, hasData: false }
    const snap = computeVitalitySnapshot(sig, given)
    expect(snap.dataStatus).toBe(expected)
    expect(snap.pillars.filter((p) => p.score !== null).every((p) => p.dataStatus === expected)).toBe(true)
    expect(snap.pillars[3].dataStatus).toBe('insufficient_evidence')
  })

  it('below three measured pillars the snapshot is insufficient_evidence whatever the provenance', () => {
    const sig = healthySignals()
    sig.finance.hasData = false
    sig.people.hasData = false
    sig.market.hasData = false
    expect(computeVitalitySnapshot(sig, 'real').dataStatus).toBe('insufficient_evidence')
  })
})

describe('reason codes for partial evidence (WP04 review round)', () => {
  it('assets without records, records without assets and pending-only proposals are partial, nothing recorded is not', () => {
    const sig = healthySignals()
    sig.operations = { ...sig.operations, totalOpsRecords30d: 0, validOpsRecords30d: 0 }
    sig.governance = { ...sig.governance, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 2 }
    const partial = compute(sig)
    expect(partial.pillars[2].reasonCode).toBe('no_records')
    expect(partial.pillars[4].reasonCode).toBe('pending_not_decided')
    expect(pillarNoScoreLabelVi(partial.pillars[2])).toBe('Chưa đủ bằng chứng')
    expect(pillarNoScoreLabelVi(partial.pillars[4])).toBe('Chưa đủ bằng chứng')
    expect(partial.pillars[2].reasonVi).toContain('Có tài sản')
    expect(partial.pillars[4].reasonVi).toContain('đang chờ')
    sig.operations = { ...sig.operations, totalAssets: 0, totalOpsRecords30d: 4, validOpsRecords30d: 4 }
    const noAssets = compute(sig).pillars[2]
    expect(noAssets.reasonCode).toBe('no_assets')
    expect(pillarNoScoreLabelVi(noAssets)).toBe('Chưa đủ bằng chứng')
    sig.governance = { ...sig.governance, hasData: false, pendingProposals: 0 }
    expect(pillarNoScoreLabelVi(compute(sig).pillars[4])).toBe('Chưa có dữ liệu') // nothing_decided, nothing recorded
  })
})

describe('a strong pillar never sets a problem state (WP04 round 3)', () => {
  it('finance 100, people 100, governance 93 with a 26 h median is not ops_bottleneck', () => {
    const sig = healthySignals()
    sig.finance = { hasData: true, income30dVnd: 100_000_000, expense30dVnd: 0, netCashflow30dVnd: 100_000_000, postingCount30d: 12, overdueSettlements: 0 }
    sig.people = { hasData: true, activeMembers: 10, totalMembers: 10, linkedAccounts: 10, departmentCount: 2 }
    sig.governance = { hasData: true, proposalsDecided30d: 10, proposalsApproved30d: 10, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: 26 }
    sig.operations.hasData = false
    sig.market.hasData = false
    const snap = compute(sig)
    expect(snap.pillars.map((p) => p.score)).toEqual([100, 100, null, null, 93])
    expect(snap.pillars[4].status).toBe('strong')
    expect(snap.state).not.toBe('ops_bottleneck')
    expect(snap.diagnosisVi).not.toContain('giải tỏa quy trình')
  })

  it('all five measured, governance strong with a 26 h median: thriving, not a bottleneck', () => {
    const sig = healthySignals()
    sig.governance.medianDecisionHours = 26
    const snap = compute(sig)
    expect(snap.pillars[4].status).toBe('strong')
    expect(snap.state).toBe('thriving')
  })

  it('a strong market with one unattended handoff is not market_slowdown; a watch market with two is', () => {
    const strong = healthySignals()
    strong.market = { hasData: true, salesCount30d: 8, prevSalesCount30d: 4, customerSessions30d: 4, unattendedHandoffs: 1 }
    const strongSnap = compute(strong)
    expect(strongSnap.pillars[3].status).toBe('strong')
    expect(strongSnap.state).toBe('thriving')
    const weak = healthySignals()
    weak.market = { hasData: true, salesCount30d: 8, prevSalesCount30d: 4, customerSessions30d: 4, unattendedHandoffs: 2 }
    const weakSnap = compute(weak)
    expect(weakSnap.pillars[3].status).not.toBe('strong')
    expect(weakSnap.state).toBe('market_slowdown')
  })

  it('a non-strong finance still sets cash_strained from overdue settlements', () => {
    const sig = healthySignals()
    sig.finance = { ...sig.finance, income30dVnd: 100_000_000, netCashflow30dVnd: 10_000_000, expense30dVnd: 90_000_000, overdueSettlements: 2 }
    const snap = compute(sig)
    expect(snap.pillars[0].status).not.toBe('strong')
    expect(snap.state).toBe('cash_strained')
  })

  it('a non-strong operations with overdue maintenance still sets ops_bottleneck', () => {
    const sig = healthySignals()
    sig.operations.overdueMaintenanceAssets = 3
    const snap = compute(sig)
    expect(snap.pillars[2].status).not.toBe('strong')
    expect(snap.state).toBe('ops_bottleneck')
  })

  it('a non-strong governance with stale proposals still sets ops_bottleneck', () => {
    const sig = healthySignals()
    sig.governance = { ...sig.governance, pendingOver24h: 4, medianDecisionHours: 36 }
    const snap = compute(sig)
    expect(snap.pillars[4].status).not.toBe('strong')
    expect(snap.state).toBe('ops_bottleneck')
  })
})

describe('deterministic strategy goals follow the measured pillars (WP04 round 3)', () => {
  const keys = (s: ReturnType<typeof compute>) => buildDeterministicStrategy(s).goals.map((g) => g.key)

  it('all five measured: the goals are unchanged', () => {
    expect(keys(compute(healthySignals()))).toEqual(['net_cashflow_vnd', 'revenue_30d_vnd', 'active_team_rate', 'asset_compliance_rate', 'decision_sla_hours'])
  })

  it('finance unmeasured (expenses only): no cash flow or revenue goal', () => {
    const sig = healthySignals()
    sig.finance = { hasData: true, income30dVnd: 0, expense30dVnd: 50_000_000, netCashflow30dVnd: -50_000_000, postingCount30d: 3, overdueSettlements: 0 }
    expect(keys(compute(sig))).toEqual(['active_team_rate', 'asset_compliance_rate', 'decision_sla_hours'])
  })

  it('market unmeasured: no market-derived goal (the strategy has none) and the other goals stay', () => {
    const sig = healthySignals()
    sig.market = { ...sig.market, hasData: false }
    expect(keys(compute(sig))).toEqual(['net_cashflow_vnd', 'revenue_30d_vnd', 'active_team_rate', 'asset_compliance_rate', 'decision_sla_hours'])
  })

  it('people, operations and governance unmeasured: their goals are gone too', () => {
    const sig = healthySignals()
    sig.people = { ...sig.people, departmentCount: 0 }
    sig.operations = { ...sig.operations, totalOpsRecords30d: 0 }
    sig.governance = { ...sig.governance, proposalsDecided30d: 0 }
    expect(keys(compute(sig))).toEqual(['net_cashflow_vnd', 'revenue_30d_vnd'])
  })
})

describe('foundational with measured pillars names what is missing (WP04 round 3)', () => {
  it('two measured pillars: the diagnosis and the priorities name the unmeasured ones and do not advise standardising', () => {
    const sig = healthySignals()
    sig.operations.hasData = false
    sig.market.hasData = false
    sig.governance.hasData = false
    const snap = compute(sig)
    expect(snap.state).toBe('foundational')
    expect(snap.diagnosisVi).toBe('Chưa đo được Vận hành & Tài sản, Khách hàng & Thị trường, Nhịp Quyết định & AI; cần bổ sung dữ liệu để chẩn đoán.')
    const plan = buildDeterministicStrategy(snap)
    expect(plan.priorities).toHaveLength(3)
    expect(plan.priorities.every((p) => p.startsWith('Bổ sung dữ liệu cho '))).toBe(true)
    expect(JSON.stringify(plan)).not.toMatch(/Hoàn thiện danh mục|chuẩn hóa/)
  })

  it('nothing measured keeps the existing sentences', () => {
    const sig = healthySignals()
    for (const k of ['finance', 'people', 'operations', 'market', 'governance'] as const) sig[k].hasData = false
    const snap = compute(sig)
    expect(snap.diagnosisVi).toBe('Tổ chức mới khởi tạo dữ liệu; cần ghi nhận thêm giao dịch sổ cái, nhân sự và tài sản để AI chẩn đoán chính xác.')
    expect(buildDeterministicStrategy(snap).priorities[0]).toBe('Hoàn thiện danh mục phòng ban, nhân sự và tài sản cố định cốt lõi')
  })
})

describe('overdue settlements are money owed to households (WP04 round 4)', () => {
  const strongFinanceWithOverdue = (overdue: number) => {
    const sig = healthySignals()
    sig.finance = { hasData: true, income30dVnd: 100_000_000, expense30dVnd: 50_000_000, netCashflow30dVnd: 50_000_000, postingCount30d: 12, overdueSettlements: overdue }
    return sig
  }

  it('two overdue settlements with a strong finance pillar (78) and a composite above 72 is cash_strained, never thriving', () => {
    const snap = compute(strongFinanceWithOverdue(2))
    expect(snap.pillars[0].score).toBe(78)
    expect(snap.pillars[0].status).toBe('strong')
    expect(snap.overallScore!).toBeGreaterThanOrEqual(72) // above the thriving threshold
    expect(snap.state).toBe('cash_strained')
    expect(snap.state).not.toBe('thriving')
    expect(snap.diagnosisVi).toContain('Cần ưu tiên bảo vệ dòng tiền vì còn 2 kỳ quyết toán quá hạn chi trả cho hộ.')
    expect(snap.diagnosisVi).not.toMatch(/\/100\.$/)
    expect(snap.diagnosisVi).not.toContain('sẵn sàng mở rộng')
  })

  it('one overdue settlement with a strong finance pillar stays as before (thriving)', () => {
    const snap = compute(strongFinanceWithOverdue(1))
    expect(snap.pillars[0].status).toBe('strong')
    expect(snap.state).toBe('thriving')
  })

  it('a non-strong low-score finance still names its score, not settlements', () => {
    const sig = healthySignals()
    sig.finance = { hasData: true, income30dVnd: 120_000_000, expense30dVnd: 195_000_000, netCashflow30dVnd: -75_000_000, postingCount30d: 8, overdueSettlements: 0 }
    const snap = compute(sig)
    expect(snap.state).toBe('cash_strained')
    expect(snap.diagnosisVi).toContain(`${snap.pillars[0].nameVi} đang ở mức ${snap.pillars[0].score}/100.`)
  })

  it('the governance case (93 with a 26 h median) still sets no problem state', () => {
    const sig = healthySignals()
    sig.governance.medianDecisionHours = 26
    expect(compute(sig).state).toBe('thriving')
  })
})

describe('a failed source is not missing data (WP04 round 4)', () => {
  const failedAndMissing = () => {
    const sig = healthySignals()
    sig.finance = { ...sig.finance, hasData: false, sourceError: true } // failed read
    sig.market = { ...sig.market, hasData: false } // nothing recorded
    return compute(sig)
  }

  it('the diagnosis has both sentences, each naming the right pillar', () => {
    const snap = failedAndMissing()
    expect(snap.state).toBe('foundational')
    expect(snap.diagnosisVi).toBe(
      'Chưa đo được Khách hàng & Thị trường; cần bổ sung dữ liệu để chẩn đoán. Không đọc được dữ liệu của Tài chính & Dòng tiền.',
    )
  })

  it('the stored priorities name only the unmeasured pillar and say nothing about the failure', () => {
    const plan = buildDeterministicStrategy(failedAndMissing())
    expect(plan.priorities).toHaveLength(1)
    expect(plan.priorities[0]).toMatch(/^Bổ sung dữ liệu cho Khách hàng & Thị trường/)
    expect(JSON.stringify(plan)).not.toMatch(/Thử tải lại|Tài chính & Dòng tiền|Không đọc được/)
  })

  it('only a failed pillar (nothing missing): one sentence, and a neutral priority that does not mention it', () => {
    const sig = healthySignals()
    sig.finance = { ...sig.finance, hasData: false, sourceError: true }
    const snap = compute(sig)
    expect(snap.diagnosisVi).toBe('Không đọc được dữ liệu của Tài chính & Dòng tiền.')
    const plan = buildDeterministicStrategy(snap)
    expect(plan.priorities).toEqual(['Duy trì ghi nhận dữ liệu đều đặn ở các trụ cột đã đo'])
    expect(JSON.stringify(plan)).not.toMatch(/Thử tải lại|Tài chính & Dòng tiền/)
  })
})
